/**
 * تشغيل مرة واحدة بعد ضبط كلمة مرور MySQL في ملف .env:
 *   node setup-db.js
 */
const path = require('path');
const fs = require('fs');
const mysql = require('mysql2/promise');

require('dotenv').config({ path: path.join(__dirname, '.env') });

const password = process.env.DB_PASSWORD ?? '';

async function main() {
    console.log('جاري الاتصال بـ MySQL...');

    const admin = await mysql.createConnection({
        host: process.env.DB_HOST || 'localhost',
        user: process.env.DB_USER || 'root',
        password,
        multipleStatements: true,
    });

    const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
    await admin.query(schema);

    const dbName = process.env.DB_NAME || 'kayan_db';
    await admin.changeUser({ database: dbName });

    await admin.query(`
        INSERT IGNORE INTO branches (id, name) VALUES
        (1, 'الفرع الرئيسي - القاهرة'),
        (2, 'فرع الجيزة'),
        (3, 'فرع الإسكندرية');
    `);

    await admin.query(`
        INSERT IGNORE INTO departments (id, name) VALUES
        (1, 'الموارد البشرية'),
        (2, 'خدمة العملاء'),
        (3, 'باحثي الحالات');
    `);

    const [branches] = await admin.query('SELECT COUNT(*) AS c FROM branches');
    const [departments] = await admin.query('SELECT COUNT(*) AS c FROM departments');

    await admin.end();

    console.log('✅ تم إعداد قاعدة kayan_db بنجاح');
    console.log(`   الفروع: ${branches[0].c} | الأقسام: ${departments[0].c}`);
}

main().catch((err) => {
    if (err.code === 'ER_ACCESS_DENIED_ERROR') {
        console.error('\n❌ رفض الاتصال — عدّل DB_PASSWORD في ملف kayan_backend/.env');
        console.error('   (نفس كلمة المرور التي تستخدمها في MySQL Workbench)\n');
    } else {
        console.error('\n❌ خطأ:', err.message, '\n');
    }
    process.exit(1);
});
