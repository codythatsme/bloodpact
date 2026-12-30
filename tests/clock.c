/* Test only. tests/machines.mjs loads this into a test host in this process only, so that ten minutes can pass at
 * once and its clock can be wrong. TEST_CLOCK names a file of three 64-bit numbers: how many seconds the clock that people
 * set is ahead, how many the one that counts since the start is, and a 1 from us to say that we are here. A test can
 * change the first two while the host runs.
 * TEST_NAMES is for a machine's command: how many seconds it takes to find that a name has no address. */
#if defined(__linux__)
#define _GNU_SOURCE
#include <dlfcn.h>
#endif
#include <netdb.h>
#include <fcntl.h>
#include <stdint.h>
#include <stdlib.h>
#include <sys/mman.h>
#include <time.h>
#include <unistd.h>

static volatile int64_t *ahead;

__attribute__((constructor)) static void start(void) {
    const char *path = getenv("TEST_CLOCK");
    int file = path ? open(path, O_RDWR) : -1;
    void *both = file < 0 ? MAP_FAILED : mmap(NULL, 24, PROT_READ | PROT_WRITE, MAP_SHARED, file, 0);
    if (both == MAP_FAILED) abort();
    ahead = both;
    ahead[2] = 1;
}

#ifdef __linux__
int clock_gettime(clockid_t which, struct timespec *t) {
    int (*real_clock)(clockid_t, struct timespec *) = dlsym(RTLD_NEXT, "clock_gettime");
    int failed = real_clock(which, t);
    if (!failed && ahead && which == CLOCK_REALTIME) t->tv_sec += ahead[0];
    if (!failed && ahead && which == CLOCK_BOOTTIME) t->tv_sec += ahead[1];
    return failed;
}

int getaddrinfo(const char *name, const char *port, const struct addrinfo *want, struct addrinfo **found) {
    const char *seconds = getenv("TEST_NAMES");
    if (seconds) { sleep((unsigned)atoi(seconds)); return EAI_NONAME; }
    int (*real_lookup)(const char *, const char *, const struct addrinfo *, struct addrinfo **) = dlsym(RTLD_NEXT, "getaddrinfo");
    return real_lookup(name, port, want, found);
}
#else
static int now(clockid_t which, struct timespec *t) {
    int failed = clock_gettime(which, t);
    if (!failed && which == CLOCK_REALTIME) t->tv_sec += ahead[0];
    if (!failed && which == CLOCK_MONOTONIC_RAW) t->tv_sec += ahead[1];
    return failed;
}

static int look_up(const char *name, const char *port, const struct addrinfo *want, struct addrinfo **found) {
    const char *seconds = getenv("TEST_NAMES");
    if (!seconds) return getaddrinfo(name, port, want, found);
    sleep((unsigned)atoi(seconds));
    return EAI_NONAME;
}

__attribute__((used, section("__DATA,__interpose"))) static const void *const swap[4] = {
    (const void *)now, (const void *)clock_gettime, (const void *)look_up, (const void *)getaddrinfo};
#endif
