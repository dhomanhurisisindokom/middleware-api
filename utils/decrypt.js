const crypto = require("crypto");

const SECRET = "ilyasai-encrypt-secret-32chars!!";

function decrypt(encryptedData) {
  const [ivHex, enc] = encryptedData.split(":");
  const iv = Buffer.from(ivHex, "hex");
  const key = Buffer.from(SECRET.slice(0, 32));
  const decipher = crypto.createDecipheriv("aes-256-cbc", key, iv);
  let decrypted = decipher.update(enc, "base64", "utf8");
  decrypted += decipher.final("utf8");
  return JSON.parse(decrypted);
}

if (require.main === module) {
  const input = process.argv[2];
  if (!input) {
    console.error("Usage: node decrypt.js <ivHex:base64Cipher>");
    process.exit(1);
  }

  const result = decrypt(input);
  console.log(JSON.stringify(result, null, 2));
}

module.exports = { decrypt };
