/* Test only. The tests load this into their test program with DYLD_INSERT_LIBRARIES, so that a made-up authority is
 * trusted there while the program itself has no such option. macOS ignores the variable for the installed program,
 * which is signed with the hardened runtime.
 * TEST_ROOT: that authority's certificate, PEM. TEST_CURL_BLIND: libcurl accepts anything, so only macOS decides.
 * TEST_REVOKED: macOS says every certificate is revoked. TEST_HERE: a NAME:PORT:ADDRESS, or two with a comma between, so
 * that a made-up name leads to this computer. */
#include <Security/Security.h>
#include <stdlib.h>
#include <string.h>

typedef void CURL;
int curl_easy_perform(CURL *);
int curl_easy_setopt(CURL *, int, ...);
void *curl_slist_append(void *, const char *);

static int perform(CURL *c) {
    curl_easy_setopt(c, 10065 /* CAINFO */, getenv("TEST_ROOT"));
    if (getenv("TEST_CURL_BLIND")) { curl_easy_setopt(c, 64 /* SSL_VERIFYPEER */, 0L); curl_easy_setopt(c, 81 /* SSL_VERIFYHOST */, 0L); }
    if (getenv("TEST_HERE")) {
        void *all = NULL;
        char *names = strdup(getenv("TEST_HERE")), *left = names, *one;
        while ((one = strsep(&left, ","))) all = curl_slist_append(all, one);
        curl_easy_setopt(c, 10203 /* RESOLVE */, all); /* never freed: it has to outlive the request */
        free(names);
    }
    return curl_easy_perform(c);
}

static bool evaluate(SecTrustRef trust, CFErrorRef *error) {
    if (getenv("TEST_REVOKED")) { *error = CFErrorCreate(NULL, kCFErrorDomainOSStatus, errSecCertificateRevoked, NULL); return false; }
    const char *path = getenv("TEST_ROOT");
    CFURLRef url = CFURLCreateFromFileSystemRepresentation(NULL, (const UInt8 *)path, (CFIndex)strlen(path), false);
    CFReadStreamRef in = CFReadStreamCreateWithFile(NULL, url);
    UInt8 pem[8192];
    CFIndex n = CFReadStreamOpen(in) ? CFReadStreamRead(in, pem, sizeof pem) : 0;
    CFDataRef data = CFDataCreate(NULL, pem, n > 0 ? n : 0);
    SecExternalFormat format = kSecFormatPEMSequence; SecExternalItemType type = kSecItemTypeCertificate; CFArrayRef roots = NULL;
    if (SecItemImport(data, NULL, &format, &type, 0, NULL, NULL, &roots) != errSecSuccess) abort();
    SecTrustSetAnchorCertificates(trust, roots);
    return SecTrustEvaluateWithError(trust, error);
}

#define SWAP(new, old) __attribute__((used, section("__DATA,__interpose"))) static const void *const swap_##new[2] = {(const void *)new, (const void *)old}
SWAP(perform, curl_easy_perform);
SWAP(evaluate, SecTrustEvaluateWithError);
