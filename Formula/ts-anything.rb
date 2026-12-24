class TsAnything < Formula
  desc "Record source behavior and verify TypeScript ports"
  homepage "https://www.npmjs.com/package/ts-anything"
  url "https://registry.npmjs.org/ts-anything/-/ts-anything-0.1.0.tgz"
  version "0.1.0"
  sha256 "34e33dd0e05c5faf09a90edf75dd92e6cbed18db8acbb71c257984bb0ca539db"
  license "MIT"

  depends_on "node"
  depends_on "python@3.12"
  depends_on "go"

  def install
    system "npm", "pack", "--pack-destination", buildpath
    system "npm", "install", "--global", "--no-audit", "--prefix", libexec, buildpath/"ts-anything-0.1.0.tgz"
    bin.install_symlink libexec/"bin/ts-anything"
  end

  test do
    assert_match "0.1.0", shell_output("#{bin}/ts-anything --version")
  end
end
