require("dotenv").config();
const { encrypt: encryptText } = require("../src/crypto");

function encrypt(data, secret = process.env.ENCRYPT_SECRET) {
  return encryptText(JSON.stringify(data), secret);
}

if (require.main === module) {
  const input = process.argv[2];
  if (!input) {
    console.error("Usage: ENCRYPT_SECRET=<active-secret> node utils/encrypt.js <jsonString>");
    process.exit(1);
  }
  try {
    console.log(encrypt(JSON.parse(input)));
  } catch (error) {
    console.error(`Error: ${error.message}`);
    process.exit(1);
  }
}

module.exports = { encrypt };
