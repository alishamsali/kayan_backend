/**
 * إضافة جدول الإشعارات notifications
 * node migrate-v4.js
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
        CREATE TABLE IF NOT EXISTS notifications (
            id          INT AUTO_INCREMENT PRIMARY KEY,
            title       VARCHAR(200) NOT NULL,
            body        TEXT         NOT NULL,
            employee_id INT NULL,
            is_read     BOOLEAN DEFAULT FALSE,
            created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
        )
    `);

    console.log('✓ migration-v4: جدول notifications جاهز');
    await conn.end();
}

main().catch((e) => {
    console.error('❌', e.message);
    process.exit(1);
});
