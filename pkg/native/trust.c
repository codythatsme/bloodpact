/* Asks macOS whether it trusts a certificate chain for a name, as Safari and URLSession do. libcurl's own
 * check accepts certificates that have been revoked; this one doesn't. */
#include <Security/Security.h>

static void drop(CFTypeRef x) { if (x) CFRelease(x); }

/* `der[0]` is the site's own certificate. On a refusal, `why` gets macOS's words for it. */
int bp_trusted(const char *host, uint8_t *const *der, const size_t *len, int n, char *why, size_t room) {
    CFMutableArrayRef certs = CFArrayCreateMutable(NULL, 0, &kCFTypeArrayCallBacks);
    CFStringRef name = CFStringCreateWithCString(NULL, host, kCFStringEncodingUTF8);
    SecPolicyRef policy = name ? SecPolicyCreateSSL(true, name) : NULL;
    SecTrustRef trust = NULL;
    CFErrorRef error = NULL;
    bool ok = certs && policy && n > 0;
    for (int i = 0; ok && i < n; i++) {
        CFDataRef data = CFDataCreate(NULL, der[i], (CFIndex)len[i]);
        SecCertificateRef cert = data ? SecCertificateCreateWithData(NULL, data) : NULL;
        if (cert) CFArrayAppendValue(certs, cert); else ok = false;
        drop(cert); drop(data);
    }
    ok = ok && SecTrustCreateWithCertificates(certs, policy, &trust) == errSecSuccess && SecTrustEvaluateWithError(trust, &error);
    CFStringRef words = !ok && error ? CFErrorCopyDescription(error) : NULL;
    if (!ok && !(words && CFStringGetCString(words, why, (CFIndex)room, kCFStringEncodingUTF8))) strlcpy(why, "macOS doesn't trust the certificate", room);
    drop(words); drop(error); drop(trust); drop(policy); drop(name); drop(certs);
    return ok;
}
