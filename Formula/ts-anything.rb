class TsAnything < Formula
  desc "Record source behavior and verify TypeScript ports"
  homepage "https://www.npmjs.com/package/ts-anything"
  url "https://registry.npmjs.org/ts-anything/-/ts-anything-0.1.0.tgz"
  version "0.1.0"
  sha256 "08ad67c335a27b2b6c0a52f49743333f81f4dbc25574f6138085310f5fa312a5"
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
