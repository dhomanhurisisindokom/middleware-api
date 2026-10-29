const crypto = require("crypto");
const { validateSecret } = require("./config");

const ALGORITHM = "aes-256-cbc";
const IV_LENGTH = 16;

/** Encrypt plaintext string to iv:ciphertext (hex:base64). */
function encrypt(text, secret = process.env.ENCRYPT_SECRET) {
  const iv = crypto.randomBytes(IV_LENGTH);
  const key = Buffer.from(validateSecret(secret), "ascii");
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return iv.toString("hex") + ":" + encrypted.toString("base64");
}

/** Decrypt iv:ciphertext (hex:base64) to plaintext string. */
function decrypt(encryptedText, secret = process.env.ENCRYPT_SECRET) {
  if (typeof encryptedText !== "string" ||
      !/^[a-fA-F0-9]{32}:[A-Za-z0-9+/]+={0,2}$/.test(encryptedText)) {
    throw new Error("Invalid encrypted payload");
  }
  const [ivHex, encrypted] = encryptedText.split(":");
  const key = Buffer.from(validateSecret(secret), "ascii");
  const ciphertext = Buffer.from(encrypted, "base64");
  if (!ciphertext.length || ciphertext.length % 16 !== 0 || ciphertext.toString("base64") !== encrypted) {
    throw new Error("Invalid encrypted payload");
  }
  const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(ivHex, "hex"));
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

module.exports = { encrypt, decrypt };
