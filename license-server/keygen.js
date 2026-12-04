#!/usr/bin/env node
'use strict';
// Tạo cặp khóa KÝ GIẤY PHÉP (Ed25519), TÁCH với khóa ký bản cập nhật. Khóa RIÊNG chỉ nằm ở máy chủ cấp phép (KHÔNG đưa lên GitHub); khóa CÔNG KHAI ghi vào orchestrator/src/license-public.pem để đóng gói vào máy khách.
//   node license-server/keygen.js C:\duong-dan\license-private.pem
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const out = process.argv[2];
if (!out) { console.error('Dùng: node license-server/keygen.js <khóa-riêng.pem>'); process.exit(2); }
if (fs.existsSync(out)) { console.error('Đã có ' + out + ' — không ghi đè (mất khóa là không cấp được giấy phép mới).'); process.exit(1); }
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
fs.writeFileSync(out, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
const pub = publicKey.export({ type: 'spki', format: 'pem' });
fs.writeFileSync(path.join(__dirname, '..', 'orchestrator', 'src', 'license-public.pem'), pub);
console.log('Khóa riêng: ' + out + '\nKhóa công khai đã ghi orchestrator/src/license-public.pem');
