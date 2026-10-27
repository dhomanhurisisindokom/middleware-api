const crypto = require("crypto");

const SECRET = "ilyasai-encrypt-secret-32chars!!";

function encrypt(data) {
  const iv = crypto.randomBytes(16);
  const key = Buffer.from(SECRET.slice(0, 32));
  const cipher = crypto.createCipheriv("aes-256-cbc", key, iv);
  let encrypted = cipher.update(JSON.stringify(data), "utf8", "base64");
  encrypted += cipher.final("base64");
  return `${iv.toString("hex")}:${encrypted}`;
}

if (require.main === module) {
  const input = process.argv[2];
  if (!input) {
    console.error("Usage: node encrypt.js <jsonString>");
    process.exit(1);
  }

  try {
    const data = JSON.parse(input);
    const result = encrypt(data);
    console.log(result);
  } catch (error) {
    console.error("Error: Invalid JSON input");
    process.exit(1);
  }
}

module.exports = { encrypt };
