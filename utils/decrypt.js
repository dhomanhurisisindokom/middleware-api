require("dotenv").config();
const { decrypt: decryptText } = require("../src/crypto");

function decrypt(encryptedData, secret = process.env.ENCRYPT_SECRET) {
  return JSON.parse(decryptText(encryptedData, secret));
}

if (require.main === module) {
  const input = process.argv[2];
  if (!input) {
    console.error("Usage: ENCRYPT_SECRET=<active-secret> node utils/decrypt.js <ivHex:base64Cipher>");
    process.exit(1);
  }
  try {
    console.log(JSON.stringify(decrypt(input), null, 2));
  } catch (error) {
    console.error(`Error: ${error.message}`);
    process.exit(1);
  }
}

module.exports = { decrypt };
