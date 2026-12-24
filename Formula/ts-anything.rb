class TsAnything < Formula
  desc "Record source behavior and verify TypeScript ports"
  homepage "https://www.npmjs.com/package/ts-anything"
  url "https://registry.npmjs.org/ts-anything/-/ts-anything-0.1.0.tgz"
  version "0.1.0"
  sha256 "b8a306a5ee7cc1ac4e39c84d0c34fc43179e3ad979d80c79c1dd12ad719c198b"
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
