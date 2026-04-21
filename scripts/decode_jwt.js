const b64 = "eyJpZCI6ImQ4MjJlMjhiLTVmOTAtNDc0NS1hOTRjLTIwNzhkZmNmZGFhOCIsImVtYWlsIjoidXNlckB1ZHJpdmUuY29tIiwicm9sZSI6WyJzZXIiXSwiZXhwIjoxNzc2NjA0MDAxfQ";
const decoded = Buffer.from(b64, 'base64').toString();
console.log(decoded);
