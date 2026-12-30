#!/bin/bash
# Generate a pinned formula from the exact release archives. No live lookups in the formula.
set -euo pipefail
tag=${1:?Release tag}
[[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]
url=https://github.com/codythatsme/bloodpact/releases/download/$tag
digest() { sha256sum "bloodpact-$1.tar.gz" | cut -c1-64; }
mac=$(digest macos-arm64)
x64=$(digest linux-x64)
arm=$(digest linux-arm64)
cat <<EOF
class Bloodpact < Formula
  desc "Approve agent access to vault logins from your phone"
  homepage "https://github.com/codythatsme/bloodpact"
  version "${tag#v}"
  license "MIT"

  on_macos do
    depends_on arch: :arm64
    depends_on macos: :sequoia
    url "$url/bloodpact-macos-arm64.tar.gz"
    sha256 "$mac"
  end

  on_linux do
    if Hardware::CPU.arm?
      url "$url/bloodpact-linux-arm64.tar.gz"
      sha256 "$arm"
    else
      url "$url/bloodpact-linux-x64.tar.gz"
      sha256 "$x64"
    end
  end

  def install
    bin.install "bloodpact"
    doc.install "LICENSE", "THIRD-PARTY-NOTICES"
  end

  def caveats
    <<~EOS
      To host, use sudo #{bin}/bloodpact host setup after installing or upgrading.
      To join a host, run its invitation command instead.
    EOS
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/bloodpact --version")
  end
end
EOF
