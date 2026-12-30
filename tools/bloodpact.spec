Name: bloodpact
Version: %{bp_version}
Release: 1
Summary: Approve agent access to vault logins from your phone
License: MIT
URL: https://github.com/codythatsme/bloodpact
Source0: bloodpact
Source1: LICENSE
Source2: THIRD-PARTY-NOTICES
Requires: glibc >= 2.28
Requires: libcurl.so.4()(64bit)
Requires: (libcurl >= 7.64.0 or libcurl-minimal >= 7.64.0)
Requires: ca-certificates
%global __os_install_post %{nil}
%global _build_id_links none
%global debug_package %{nil}

%description
Includes the client and host. Host setup is an explicit administrator action.

%install
install -Dm755 %{SOURCE0} %{buildroot}%{_bindir}/bloodpact
install -Dm644 %{SOURCE1} %{buildroot}%{_docdir}/bloodpact/LICENSE
install -Dm644 %{SOURCE2} %{buildroot}%{_docdir}/bloodpact/THIRD-PARTY-NOTICES

%files
%{_bindir}/bloodpact
%{_docdir}/bloodpact
