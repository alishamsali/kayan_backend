/**
 * توحيد حالات الموظف: pending | approved | rejected
 * node migrate-v3.js
 */
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.join(__dirname, '.env') });

async function main() {
    const conn = await mysql.createConnection({
        host: process.env.DB_HOST || 'localhost',
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD ?? '',
        database: process.env.DB_NAME || 'kayan_db',
    });

    await conn.query(`
        UPDATE employees SET status = 'pending' WHERE status IS NULL OR status = ''
    `);
    await conn.query(`
        UPDATE employees SET status = 'approved' WHERE status = 'active'
    `);
    await conn.query(`
        UPDATE employees SET status = 'rejected' WHERE status = 'suspended'
    `);

    await conn.query(`
        ALTER TABLE employees
        MODIFY COLUMN status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending'
    `);

    console.log('✓ تم تحديث عمود status إلى: pending | approved | rejected');
    await conn.end();
}

main().catch((e) => {
    console.error('❌', e.message);
    process.exit(1);
});
