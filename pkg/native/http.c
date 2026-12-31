/* One web request over the system's libcurl, loaded at run time. curl.blood is its only caller.
 * It has to be C because curl_easy_setopt and curl_easy_getinfo are variadic, which Blood can't declare. Loading
 * libcurl here gives a plain error where it's missing, and its option numbers never change, so no headers are needed. */
#define _GNU_SOURCE
#define __STDC_WANT_LIB_EXT1__ 1
#include <dlfcn.h>
#include <fcntl.h>
#include <pthread.h>
#include <signal.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <time.h>
#include <unistd.h>

/* From libsodium, which pkg/sodium builds. */
int crypto_hash_sha256(unsigned char *out, const unsigned char *in, unsigned long long n);
#if defined(__APPLE__)
int bp_trusted(const char *host, uint8_t *const *der, const size_t *len, int n, char *why, size_t room); /* trust.c */
enum { ASKS_SYSTEM = 1 };
#else
enum { ASKS_SYSTEM = 0 };
#endif

typedef void CURL;
struct curl_slist { char *data; struct curl_slist *next; };
struct curl_certinfo { int num_of_certs; struct curl_slist **certinfo; };
typedef struct { int age; const char *version; unsigned int version_num; const char *host; int features;
                 const char *ssl_version; long n; const char *libz; const char *const *protocols; } version_info;

enum { L = 0, P = 10000, F = 20000, O = 30000 };
enum {
    URL = P + 2, PROXY = P + 4, ERRORBUFFER = P + 10, POSTFIELDS = P + 15, HTTPHEADER = P + 23, CUSTOMREQUEST = P + 36,
    ACCEPT_ENCODING = P + 102, NOPROXY = P + 177, PROTOCOLS_STR = P + 318,
    DEBUGFUNCTION = F + 94, DEBUGDATA = P + 95, VERBOSE = L + 41, HEADER_OUT = 2,
    WRITEDATA = P + 1, HEADERDATA = P + 29, XFERINFODATA = P + 57, PREREQDATA = P + 313,
    WRITEFUNCTION = F + 11, HEADERFUNCTION = F + 79, XFERINFOFUNCTION = F + 219, PREREQFUNCTION = F + 312, SOCKOPTFUNCTION = F + 148, SOCKOPTDATA = P + 149,
    SSLVERSION = L + 32, NOPROGRESS = L + 43, POST = L + 47, FOLLOWLOCATION = L + 52, SSL_VERIFYPEER = L + 64, FORBID_REUSE = L + 75,
    SSL_VERIFYHOST = L + 81, HTTP_VERSION = L + 84, NOSIGNAL = L + 99, TIMEOUT_MS = L + 155,
    CONNECTTIMEOUT_MS = L + 156, CERTINFO = L + 172, PROTOCOLS = L + 181, TCP_KEEPALIVE = L + 213, PATH_AS_IS = L + 234,
    DISALLOW_USERNAME_IN_URL = L + 278, HTTP09_ALLOWED = L + 285,
    POSTFIELDSIZE_LARGE = O + 120, MAXFILESIZE_LARGE = O + 117,
    INFO_RESPONSE_CODE = 0x200002, INFO_CERTINFO = 0x400022, INFO_OS_ERRNO = 0x200019
};

/* Results. Blood turns these into its own error type. */
enum { OK, NOT_TRUSTED, SEND_FAILED, TOO_LARGE, TIMED_OUT, NO_TLS, INVALID, NO_LIBCURL, TOO_OLD };

static struct {
    void *lib;
    int (*global_init)(long);
    version_info *(*version)(int);
    CURL *(*init)(void);
    int (*setopt)(CURL *, int, ...);
    int (*getinfo)(CURL *, int, ...);
    int (*perform)(CURL *);
    void (*cleanup)(CURL *);
    struct curl_slist *(*append)(struct curl_slist *, const char *);
    void (*free_all)(struct curl_slist *);
    const char *(*strerror)(int);
    int state;
} C;
static pthread_once_t once = PTHREAD_ONCE_INIT;

static void load(void) {
#if defined(__APPLE__)
    const char *names[] = {"/usr/lib/libcurl.4.dylib"};
#else
    const char *names[] = {"libcurl.so.4", "libcurl-gnutls.so.4"};
#endif
    C.state = NO_LIBCURL;
    for (size_t i = 0; !C.lib && i < sizeof names / sizeof *names; i++) C.lib = dlopen(names[i], RTLD_NOW | RTLD_LOCAL);
    if (!C.lib) return;
#define GET(field, symbol) if (!(*(void **)&C.field = dlsym(C.lib, symbol))) return
    GET(global_init, "curl_global_init"); GET(version, "curl_version_info"); GET(init, "curl_easy_init");
    GET(setopt, "curl_easy_setopt"); GET(getinfo, "curl_easy_getinfo"); GET(perform, "curl_easy_perform");
    GET(cleanup, "curl_easy_cleanup"); GET(append, "curl_slist_append"); GET(free_all, "curl_slist_free_all");
    GET(strerror, "curl_easy_strerror");
    /* libcurl writes TLS session keys to the file this names, if it's set. */
    unsetenv("SSLKEYLOGFILE");
    if (C.global_init(3) != 0) return;
    C.state = C.version(0)->features & 4 /* TLS */ ? OK : NO_LIBCURL;
}

static void wipe(void *p, size_t n) {
#if defined(__APPLE__)
    memset_s(p, n, 0, n);
#else
    explicit_bzero(p, n);
#endif
}

typedef struct { uint8_t *at; size_t len, cap; } Buf;
static int put(Buf *b, const void *d, size_t n) {
    if (n > b->cap - b->len) {
        size_t cap = b->cap ? b->cap : 4096;
        while (cap < b->len + n) cap *= 2;
        /* A fresh block, so what the site sent back isn't left behind in freed memory. */
        uint8_t *to = malloc(cap);
        if (!to) return 0;
        if (b->len) memcpy(to, b->at, b->len);
        if (b->at) { wipe(b->at, b->cap); free(b->at); }
        b->at = to; b->cap = cap;
    }
    if (n) memcpy(b->at + b->len, d, n);
    b->len += n;
    return 1;
}

static void drop(Buf *b) { if (b->at) { wipe(b->at, b->cap); free(b->at); } memset(b, 0, sizeof *b); }

typedef struct {
    CURL *curl;
    pthread_t thread;
    int done;          /* closed when the thread is finished */
    atomic_int stop, owners;
    /* What to send, and the limits. */
    char *url, *method;
    struct curl_slist *lines;
    Buf send;
    int pinned;
    uint8_t pin[32];
    uint64_t most, connect_ms, idle_ms, total_ms;
    /* What came back. `why` is our own reason for giving up, `code` is curl's. */
    Buf head, body;
    int head_done, sent, why, code, result;
    uint64_t seen, moved, last_ms;
    char error[256], refused[200];
} Http;

static uint64_t now_ms(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return (uint64_t)t.tv_sec * 1000 + (uint64_t)t.tv_nsec / 1000000; }

/* Some system libcurl builds report zero request size on failure. Record only the
 * outgoing header event. Never copy or print the trace, which can contain secrets. */
static int on_trace(CURL *curl, int type, char *bytes, size_t n, void *p) {
    (void)curl; (void)bytes;
    if (type == HEADER_OUT && n) ((Http *)p)->sent = 1;
    return 0;
}

/* Keeps the last header block. A 1xx answer starts over, and trailers after the body are dropped. */
static size_t on_head(char *d, size_t one, size_t n, void *p) {
    Http *h = p; n *= one; h->seen += n;
    if (h->head_done) return n;
    if (n >= 5 && !memcmp(d, "HTTP/", 5)) h->head.len = 0;
    if (h->head.len + n > 512 * 1024) { h->why = TOO_LARGE; return 0; }
    if (!put(&h->head, d, n)) return 0;
    if ((n == 2 && d[0] == '\r') || (n == 1 && d[0] == '\n')) {
        long code = 0; C.getinfo(h->curl, INFO_RESPONSE_CODE, &code);
        if (code >= 200) h->head_done = 1;
    }
    return n;
}

static size_t on_body(char *d, size_t one, size_t n, void *p) {
    Http *h = p; n *= one; h->seen += n;
    if (n > h->most - h->body.len) { h->why = TOO_LARGE; return 0; }
    return put(&h->body, d, n) ? n : 0;
}

/* Called about once a second, and more often while data moves. */
static int on_tick(void *p, int64_t dt, int64_t dn, int64_t ut, int64_t un) {
    (void)dt; (void)dn; (void)ut; Http *h = p; uint64_t t = now_ms(), moved = h->seen + (uint64_t)un;
    if (moved != h->moved) { h->moved = moved; h->last_ms = t; }
    if (h->stop) { h->why = SEND_FAILED; return 1; }
    if (h->idle_ms && t - h->last_ms >= h->idle_ms) { h->why = TIMED_OUT; return 1; }
    return 0;
}

static int unbase64(const char *s, uint8_t *out, size_t *n) {
    uint32_t v = 0; int bits = 0; *n = 0;
    for (; *s && *s != '-' && *s != '='; s++) {
        int c = *s, x;
        if (c == '\n' || c == '\r') continue;
        x = c >= 'A' && c <= 'Z' ? c - 'A' : c >= 'a' && c <= 'z' ? c - 'a' + 26 : c >= '0' && c <= '9' ? c - '0' + 52 : c == '+' ? 62 : c == '/' ? 63 : -1;
        if (x < 0) return 0;
        v = v << 6 | (uint32_t)x; bits += 6;
        if (bits >= 8) { bits -= 8; out[(*n)++] = (uint8_t)(v >> bits); }
    }
    return *n > 0;
}

/* One certificate from curl's list, decoded. The caller frees it. */
static uint8_t *der_of(const struct curl_slist *s, size_t *n) {
    static const char lead[] = "Cert:-----BEGIN CERTIFICATE-----";
    for (; s; s = s->next) {
        if (strncmp(s->data, lead, sizeof lead - 1)) continue;
        const char *pem = s->data + sizeof lead - 1;
        uint8_t *der = malloc(strlen(pem) + 1);
        if (der && unbase64(pem, der, n)) return der;
        free(der);
        break;
    }
    return NULL;
}

/* Whether the site's own certificate has exactly the pinned SHA-256. */
static int is_pinned(Http *h, const struct curl_certinfo *info) {
    size_t n; uint8_t *der = der_of(info->certinfo[0], &n), sum[32];
    int same = der && crypto_hash_sha256(sum, der, n) == 0 && !memcmp(sum, h->pin, 32);
    free(der);
    if (!same) snprintf(h->refused, sizeof h->refused, "the site's certificate isn't the pinned one");
    return same;
}

#if defined(__APPLE__)
static int system_trusts(Http *h, const struct curl_certinfo *info) {
    enum { MOST = 16 };
    uint8_t *der[MOST]; size_t len[MOST]; int n = 0, ok = info->num_of_certs <= MOST;
    while (ok && n < info->num_of_certs) if ((der[n] = der_of(info->certinfo[n], &len[n]))) n++; else ok = 0;
    /* curl.blood's check leaves only a plain name or address here, with no user name or brackets. */
    const char *from = strstr(h->url, "://") + 3;
    char *host = strndup(from, strcspn(from, ":/?"));
    ok = ok && host && bp_trusted(host, der, len, n, h->refused, sizeof h->refused);
    free(host);
    while (n) free(der[--n]);
    return ok;
}
#else
static int system_trusts(Http *h, const struct curl_certinfo *info) { (void)h; (void)info; return 1; }
#endif
/* Runs once the TLS handshake is done and before any of the request is sent. */
static int before_send(void *p, char *ip, char *local, int port, int local_port) {
    (void)ip; (void)local; (void)port; (void)local_port;
    Http *h = p;
    if (h->stop) return 1;
    struct curl_certinfo *info = NULL;
    if (C.getinfo(h->curl, INFO_CERTINFO, &info) == 0 && info && info->num_of_certs > 0
        && (h->pinned ? is_pinned(h, info) : system_trusts(h, info))) return 0;
    if (!h->refused[0]) snprintf(h->refused, sizeof h->refused, "the site's certificate can't be read");
    h->why = NOT_TRUSTED;
    return 1;
}

/* A program started while a request runs must not inherit its connection. */
static int on_socket(void *p, int fd, int purpose) {
    (void)purpose;
    /* A resolver can return after the caller has stopped waiting. */
    if (((Http *)p)->stop) return 1;
    fcntl(fd, F_SETFD, FD_CLOEXEC);
    return 0;
}

static char *text(const uint8_t *d, size_t n) {
    if (n && memchr(d, 0, n)) return NULL;
    char *s = malloc(n + 1);
    if (s) { if (n) memcpy(s, d, n); s[n] = 0; }
    return s;
}

int32_t bp_http_state(int32_t pins) {
    pthread_once(&once, load);
    if (C.state != OK) return C.state;
    /* HTTP09_ALLOWED needs 7.64.0. Checking the certificate before sending needs PREREQFUNCTION (7.80.0). */
    unsigned int minimum = (pins || ASKS_SYSTEM) ? 0x075000 : 0x074000;
    return C.version(0)->version_num >= minimum ? OK : TOO_OLD;
}
size_t bp_http_version(uint8_t *out, size_t n) {
    if (bp_http_state(0) == NO_LIBCURL) return 0;
    version_info *v = C.version(0); char s[256];
    int k = snprintf(s, sizeof s, "%s %s", v->version, v->ssl_version ? v->ssl_version : "no TLS");
    size_t m = k < 0 ? 0 : (size_t)k; if (m > n) m = n;
    memcpy(out, s, m); return m;
}

uint64_t bp_http_new(const uint8_t *method, size_t mn, const uint8_t *url, size_t un, const uint8_t *pin, size_t pn, uint64_t most, uint64_t idle_ms) {
    if (bp_http_state(pn != 0) != OK || (pn != 0 && pn != 32)) return 0;
    Http *h = calloc(1, sizeof *h);
    if (!h) return 0;
    atomic_init(&h->owners, 1);
    atomic_init(&h->stop, 0);
    h->method = text(method, mn); h->url = text(url, un); h->most = most; h->idle_ms = idle_ms;
    if (pn) { h->pinned = 1; memcpy(h->pin, pin, 32); }
    if (!h->method || !h->url || !(h->curl = C.init())) { free(h->method); if (h->url) wipe(h->url, un); free(h->url); free(h); return 0; }
    return (uint64_t)(uintptr_t)h;
}

int32_t bp_http_header(uint64_t id, const uint8_t *line, size_t n) {
    Http *h = (Http *)(uintptr_t)id; char *s = text(line, n);
    if (!s) return INVALID;
    struct curl_slist *l = C.append(h->lines, s);
    wipe(s, n); free(s);
    if (!l) return INVALID;
    h->lines = l; return OK;
}

static int run(Http *h) {
    CURL *c = h->curl; int bad = 0; const uint8_t *body = h->send.at; size_t n = h->send.len;
#define SET(o, v) (bad |= C.setopt(c, o, v))
    SET(ERRORBUFFER, h->error); SET(NOSIGNAL, 1L); SET(URL, h->url); SET(PATH_AS_IS, 1L); SET(DISALLOW_USERNAME_IN_URL, 1L);
    if (C.setopt(c, PROTOCOLS_STR, "http,https") != 0) SET(PROTOCOLS, 3L); /* before 7.85 */
    SET(FOLLOWLOCATION, 0L); SET(PROXY, ""); SET(NOPROXY, "*"); SET(HTTP09_ALLOWED, 0L); SET(HTTP_VERSION, 2L /* 1.1 */);
    SET(SSLVERSION, 6L /* TLS 1.2 or newer */); SET(TCP_KEEPALIVE, 1L); SET(FORBID_REUSE, 1L); SET(ACCEPT_ENCODING, "");
    if (h->pinned || (ASKS_SYSTEM && strncmp(h->url, "http://", 7))) {
        /* 7.80 added the callback that runs between the TLS handshake and the request. Older ones refuse it here. */
        if (C.setopt(c, PREREQFUNCTION, before_send) != 0) { snprintf(h->error, sizeof h->error, "checking the certificate needs libcurl 7.80 or newer"); return TOO_OLD; }
        SET(PREREQDATA, h); SET(CERTINFO, 1L);
    }
    SET(SSL_VERIFYPEER, h->pinned ? 0L : 1L); SET(SSL_VERIFYHOST, h->pinned ? 0L : 2L);
    if (n || !strcmp(h->method, "POST")) { SET(POST, 1L); SET(POSTFIELDSIZE_LARGE, (int64_t)n); SET(POSTFIELDS, n ? (const char *)body : ""); }
    SET(CUSTOMREQUEST, h->method); SET(HTTPHEADER, h->lines);
    /* Install the sink before enabling events so curl cannot trace to stderr. */
    SET(DEBUGFUNCTION, on_trace); SET(DEBUGDATA, h);
    if (!bad) SET(VERBOSE, 1L);
    SET(HEADERFUNCTION, on_head); SET(HEADERDATA, h); SET(WRITEFUNCTION, on_body); SET(WRITEDATA, h);
    SET(XFERINFOFUNCTION, on_tick); SET(XFERINFODATA, h); SET(NOPROGRESS, 0L); SET(SOCKOPTFUNCTION, on_socket); SET(SOCKOPTDATA, h);
    SET(CONNECTTIMEOUT_MS, (long)h->connect_ms); SET(TIMEOUT_MS, (long)h->total_ms); SET(MAXFILESIZE_LARGE, (int64_t)h->most);
    if (bad) { snprintf(h->error, sizeof h->error, "libcurl refused an option"); return INVALID; }
    h->last_ms = now_ms();
    h->code = C.perform(c);
    if (h->code == 0) return OK;
    if (h->refused[0]) { memcpy(h->error, h->refused, sizeof h->refused); return h->why; }
    if (!h->error[0]) snprintf(h->error, sizeof h->error, "%s", C.strerror(h->code));
    long os = 0; size_t used = strlen(h->error);
    if (C.getinfo(c, INFO_OS_ERRNO, &os) == 0 && os) snprintf(h->error + used, sizeof h->error - used, " (errno %ld)", os);
    if (h->why) return h->why;
    switch (h->code) {
    case 51: case 60: case 83: case 90: case 91: return NOT_TRUSTED;
    case 35: return NO_TLS;
    case 28: return TIMED_OUT;
    case 63: return TOO_LARGE;
    default: return SEND_FAILED;
    }
}

void bp_http_free(uint64_t id);

static void *work(void *p) {
    Http *h = p;
    h->result = run(h);
    close(h->done);
    bp_http_free((uint64_t)(uintptr_t)h);
    return NULL;
}
/* Runs the request on a thread of its own, so it holds none of the caller's task slots. Answers a
 * descriptor that reads end-of-file once it's done, or -1. Follow success with finish or abandon. */
int32_t bp_http_start(uint64_t id, const uint8_t *body, size_t n, uint64_t connect_ms, uint64_t total_ms) {
    Http *h = (Http *)(uintptr_t)id; int ends[2]; sigset_t all, old;
    h->connect_ms = connect_ms; h->total_ms = total_ms;
    if (!put(&h->send, body, n) || pipe(ends) != 0) return -1;
    fcntl(ends[0], F_SETFD, FD_CLOEXEC); fcntl(ends[1], F_SETFD, FD_CLOEXEC);
    h->done = ends[1];
    /* Signals go to the program's own threads. */
    sigfillset(&all); pthread_sigmask(SIG_SETMASK, &all, &old);
    atomic_fetch_add(&h->owners, 1);
    int bad = pthread_create(&h->thread, NULL, work, h);
    pthread_sigmask(SIG_SETMASK, &old, NULL);
    if (bad) { bp_http_free(id); close(ends[0]); close(ends[1]); return -1; }
    return ends[0];
}

/* Only join after EOF. A synchronous resolver can block even curl's progress callback.
 * The worker owns a separate reference and uses no borrowed Blood storage. */
void bp_http_abandon(uint64_t id, int32_t fd) {
    Http *h = (Http *)(uintptr_t)id;
    h->stop = 1;
    close(fd);
    pthread_detach(h->thread);
}
void bp_http_stop(uint64_t id) { ((Http *)(uintptr_t)id)->stop = 1; }
int32_t bp_http_finish(uint64_t id, int32_t fd) { Http *h = (Http *)(uintptr_t)id; pthread_join(h->thread, NULL); close(fd); return h->result; }
int32_t bp_http_curl_code(uint64_t id) { return ((Http *)(uintptr_t)id)->code; }
/* Whether any of the request left this computer, so a caller can tell "not sent" from "no answer". */
int32_t bp_http_sent(uint64_t id) { return ((Http *)(uintptr_t)id)->sent; }
int32_t bp_http_status(uint64_t id) { long n = 0; C.getinfo(((Http *)(uintptr_t)id)->curl, INFO_RESPONSE_CODE, &n); return (int32_t)n; }
static Buf pick(uint64_t id, uint32_t which) {
    Http *h = (Http *)(uintptr_t)id;
    if (which == 0) return h->head;
    if (which == 1) return h->body;
    return (Buf){(uint8_t *)h->error, strlen(h->error), 0};
}

size_t bp_http_size(uint64_t id, uint32_t which) { return pick(id, which).len; }
size_t bp_http_read(uint64_t id, uint32_t which, uint8_t *out, size_t n) { Buf b = pick(id, which); if (n > b.len) n = b.len; if (n) memcpy(out, b.at, n); return n; }
void bp_http_free(uint64_t id) {
    Http *h = (Http *)(uintptr_t)id;
    if (atomic_fetch_sub(&h->owners, 1) != 1) return;
    for (struct curl_slist *s = h->lines; s; s = s->next) { size_t n = strlen(s->data); wipe(s->data, n); }
    C.cleanup(h->curl); C.free_all(h->lines); drop(&h->head); drop(&h->body); drop(&h->send);
    wipe(h->url, strlen(h->url)); free(h->url); free(h->method);
    wipe(h, sizeof *h); free(h);
}
