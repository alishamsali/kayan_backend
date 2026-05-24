const path = require('path');
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const db = require('./db');
const { distanceMeters, isInsideGeofence } = require('./utils/geofence');

const app = express();
const ADMIN_SECRET = process.env.ADMIN_SECRET || 'kayan_admin_2026';

app.use(cors({
    origin: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'x-admin-secret', 'X-Admin-Secret'],
}));
app.use(express.json());

function getAdminSecret(req) {
    return (
        req.headers['x-admin-secret'] ||
        req.headers['X-Admin-Secret'] ||
        req.body?.admin_secret ||
        req.query?.admin_secret ||
        ''
    ).trim();
}

function requireAdmin(req, res, next) {
    const key = getAdminSecret(req);
    if (key !== ADMIN_SECRET) {
        return res.status(403).json({
            message: 'غير مصرح — مفتاح الإدارة غير صحيح (الافتراضي: kayan_admin_2026)',
        });
    }
    next();
}

// دخول الإدارة (يعمل من Flutter Web بدون مشاكل CORS للهيدر)
app.post('/api/admin/login', (req, res) => {
    const key = getAdminSecret(req);
    if (key !== ADMIN_SECRET) {
        return res.status(403).json({ message: 'مفتاح الإدارة غير صحيح' });
    }
    return res.status(200).json({ ok: true, message: 'تم الدخول للوحة الإدارة بنجاح' });
});

const EMPLOYEE_SELECT = `
    e.id, e.full_name, e.phone_number, e.national_id, e.username,
    e.job_title, e.branch_id, e.department_id, e.device_id, e.status, e.role,
    b.name AS branch_name, d.name AS department_name,
    b.latitude AS branch_latitude, b.longitude AS branch_longitude,
    b.geofence_radius_meters AS branch_geofence_radius
`;

function dbErrorResponse(error) {
    if (error.code === 'ER_ACCESS_DENIED_ERROR') {
        return {
            message: 'فشل الاتصال بقاعدة البيانات — راجع ملف .env',
            code: error.code,
        };
    }
    if (error.code === 'ER_BAD_DB_ERROR') {
        return { message: 'قاعدة kayan_db غير موجودة — شغّل: node setup-db.js', code: error.code };
    }
    if (error.code === 'ER_NO_SUCH_TABLE') {
        return { message: 'جداول ناقصة — شغّل: node migrate-v2.js', code: error.code };
    }
    return { message: 'حدث خطأ في قاعدة البيانات', code: error.code || 'DB_ERROR' };
}

app.get('/api/health', async (req, res) => {
    try {
        await db.testConnection();
        return res.status(200).json({ ok: true, database: 'connected', message: 'Kayan API running' });
    } catch (error) {
        return res.status(503).json({ ok: false, database: 'disconnected', ...dbErrorResponse(error) });
    }
});

app.get('/api/branches', async (req, res) => {
    try {
        const [rows] = await db.execute(
            `SELECT id, name, latitude, longitude, geofence_radius_meters FROM branches ORDER BY name`
        );
        return res.status(200).json(rows);
    } catch (error) {
        console.error('branches:', error.message);
        return res.status(500).json(dbErrorResponse(error));
    }
});

app.get('/api/departments', async (req, res) => {
    try {
        const [rows] = await db.execute('SELECT id, name FROM departments ORDER BY name');
        return res.status(200).json(rows);
    } catch (error) {
        console.error('departments:', error.message);
        return res.status(500).json(dbErrorResponse(error));
    }
});

const registerHandler = async (req, res) => {
    const {
        full_name, phone_number, national_id,
        username, password, job_title,
        branch_id, department_id, device_id
    } = req.body;

    if (!full_name || !phone_number || !national_id || !username || !password || !job_title) {
        return res.status(400).json({ message: 'برجاء ملء جميع الحقول المطلوبة' });
    }
    if (!/^\d{14}$/.test(String(national_id))) {
        return res.status(400).json({ message: 'رقم البطاقة يجب أن يكون 14 رقم بالظبط' });
    }

    try {
        const [existingUser] = await db.execute(
            'SELECT id FROM employees WHERE username = ? OR national_id = ?',
            [username, national_id]
        );
        if (existingUser.length > 0) {
            return res.status(400).json({ message: 'اسم المستخدم أو رقم البطاقة مسجل مسبقاً' });
        }

        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        await db.execute(
            `INSERT INTO employees
            (full_name, phone_number, national_id, username, password_hash, job_title, branch_id, department_id, device_id, status, role)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'employee')`,
            [
                full_name, phone_number, national_id, username, hashedPassword, job_title,
                branch_id ? parseInt(branch_id) : null,
                department_id ? parseInt(department_id) : null,
                device_id || null
            ]
        );

        return res.status(201).json({
            message: 'تم إرسال بياناتك بنجاح، في انتظار مراجعة الإدارة لتفعيل الحساب'
        });
    } catch (error) {
        console.error('Register Error:', error);
        return res.status(500).json({ message: 'حدث خطأ في السيرفر أثناء التسجيل' });
    }
};

app.post('/api/employee-register', registerHandler);
app.post('/api/auth/employee-register', registerHandler);

app.post('/api/auth/login', async (req, res) => {
    const { username, password, device_id, auth_method } = req.body;

    if (!username || !password) {
        return res.status(400).json({ message: 'برجاء إدخال اسم المستخدم والرقم السري' });
    }

    try {
        const [rows] = await db.execute(
            `SELECT e.id, e.full_name, e.username, e.password_hash, e.status, e.role, e.device_id,
                    e.branch_id, b.name AS branch_name, d.name AS department_name,
                    b.latitude AS branch_latitude, b.longitude AS branch_longitude,
                    b.geofence_radius_meters AS branch_geofence_radius
             FROM employees e
             LEFT JOIN branches b ON e.branch_id = b.id
             LEFT JOIN departments d ON e.department_id = d.id
             WHERE e.username = ?`,
            [username]
        );

        if (rows.length === 0) {
            return res.status(401).json({ message: 'اسم المستخدم أو الرقم السري غير صحيح' });
        }

        const employee = rows[0];

        if (employee.status === 'pending') {
            return res.status(403).json({ message: 'حسابك قيد المراجعة، في انتظار موافقة الإدارة' });
        }
        if (employee.status === 'rejected') {
            return res.status(403).json({ message: 'تم رفض طلبك — تواصل مع الإدارة' });
        }
        if (employee.status !== 'approved') {
            return res.status(403).json({ message: 'حسابك غير مفعّل، تواصل مع الإدارة' });
        }

        const passwordMatch = await bcrypt.compare(password, employee.password_hash);
        if (!passwordMatch) {
            return res.status(401).json({ message: 'اسم المستخدم أو الرقم السري غير صحيح' });
        }

        if (device_id && employee.device_id && device_id !== employee.device_id) {
            return res.status(403).json({
                message: 'هذا الجهاز غير مسجّل لحسابك. استخدم الجهاز الذي سجّلت به'
            });
        }

        return res.status(200).json({
            message: 'تم تسجيل الدخول بنجاح',
            auth_method: auth_method || 'password',
            employee: {
                id: employee.id,
                full_name: employee.full_name,
                username: employee.username,
                role: employee.role,
                branch_id: employee.branch_id,
                branch_name: employee.branch_name,
                department_name: employee.department_name,
                branch_latitude: employee.branch_latitude,
                branch_longitude: employee.branch_longitude,
                branch_geofence_radius: employee.branch_geofence_radius,
            }
        });
    } catch (error) {
        console.error('Login Error:', error);
        return res.status(500).json({ message: 'حدث خطأ في السيرفر أثناء تسجيل الدخول' });
    }
});

app.post('/api/attendance/check-in', async (req, res) => {
    const { employee_id, device_id, latitude, longitude, auth_method } = req.body;

    if (!employee_id || !device_id) {
        return res.status(400).json({ message: 'معرّف الموظف والجهاز مطلوبان' });
    }
    if (latitude == null || longitude == null) {
        return res.status(400).json({ message: 'يجب تفعيل الموقع (GPS) لتسجيل الحضور داخل نطاق الفرع' });
    }

    try {
        const [rows] = await db.execute(
            `SELECT e.id, e.full_name, e.status, e.device_id, e.branch_id,
                    b.latitude AS branch_latitude, b.longitude AS branch_longitude,
                    b.geofence_radius_meters, b.name AS branch_name
             FROM employees e
             LEFT JOIN branches b ON e.branch_id = b.id
             WHERE e.id = ?`,
            [employee_id]
        );

        if (rows.length === 0) {
            return res.status(404).json({ message: 'الموظف غير موجود' });
        }

        const employee = rows[0];

        if (employee.status !== 'approved') {
            return res.status(403).json({ message: 'لا يمكن تسجيل الحضور — الحساب غير مفعّل' });
        }
        if (!employee.device_id) {
            return res.status(403).json({ message: 'لم يُسجَّل جهاز لهذا الحساب عند التسجيل' });
        }
        if (employee.device_id !== device_id) {
            return res.status(403).json({ message: 'جهاز غير مصرح — استخدم جهازك المسجّل' });
        }

        const userLat = parseFloat(latitude);
        const userLng = parseFloat(longitude);

        if (!employee.branch_latitude || !employee.branch_longitude) {
            return res.status(400).json({
                message: 'الفرع غير مضبوط جغرافياً — تواصل مع الإدارة لضبط Geofence'
            });
        }

        const radius = employee.geofence_radius_meters || 300;
        const dist = Math.round(
            distanceMeters(userLat, userLng, employee.branch_latitude, employee.branch_longitude)
        );

        if (!isInsideGeofence(userLat, userLng, employee.branch_latitude, employee.branch_longitude, radius)) {
            return res.status(403).json({
                message: `أنت خارج نطاق الفرع (${employee.branch_name}). المسافة: ${dist}م — المسموح: ${radius}م`,
                distance_meters: dist,
                allowed_radius_meters: radius,
            });
        }

        const method = ['biometric', 'password', 'manual'].includes(auth_method) ? auth_method : 'password';

        await db.execute(
            `INSERT INTO attendance_logs (employee_id, branch_id, latitude, longitude, distance_meters, device_id, method)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [employee_id, employee.branch_id, userLat, userLng, dist, device_id, method]
        );

        return res.status(200).json({
            message: `تم تسجيل حضور ${employee.full_name} بنجاح داخل نطاق ${employee.branch_name}`,
            checked_in_at: new Date().toISOString(),
            distance_meters: dist,
            branch_name: employee.branch_name,
        });
    } catch (error) {
        console.error('Check-in Error:', error);
        if (error.code === 'ER_NO_SUCH_TABLE') {
            return res.status(500).json({ message: 'جدول الحضور غير موجود — شغّل: node migrate-v2.js' });
        }
        return res.status(500).json({ message: 'حدث خطأ أثناء تسجيل الحضور' });
    }
});

// ——— لوحة الإدارة ———

app.get('/api/admin/stats', requireAdmin, async (req, res) => {
    try {
        const [rows] = await db.execute(`
            SELECT
                COUNT(*) AS total,
                SUM(status = 'pending') AS pending,
                SUM(status = 'approved') AS approved,
                SUM(status = 'rejected') AS rejected
            FROM employees
        `);
        const [attendanceToday] = await db.execute(`
            SELECT COUNT(*) AS today_checkins FROM attendance_logs
            WHERE DATE(check_in_at) = CURDATE()
        `);
        return res.status(200).json({
            employees: rows[0],
            attendance_today: attendanceToday[0].today_checkins,
        });
    } catch (error) {
        return res.status(500).json(dbErrorResponse(error));
    }
});

app.get('/api/admin/employees', requireAdmin, async (req, res) => {
    const status = req.query.status || 'all';
    const search = (req.query.search || '').trim();

    try {
        let sql = `
            SELECT ${EMPLOYEE_SELECT}
            FROM employees e
            LEFT JOIN branches b ON e.branch_id = b.id
            LEFT JOIN departments d ON e.department_id = d.id
            WHERE 1=1
        `;
        const params = [];

        if (status !== 'all') {
            sql += ' AND e.status = ?';
            params.push(status);
        }
        if (search) {
            sql += ` AND (e.full_name LIKE ? OR e.username LIKE ? OR e.national_id LIKE ? OR e.phone_number LIKE ?)`;
            const q = `%${search}%`;
            params.push(q, q, q, q);
        }
        sql += ' ORDER BY e.id DESC';

        const [rows] = await db.execute(sql, params);
        return res.status(200).json(rows);
    } catch (error) {
        console.error('admin employees:', error.message);
        return res.status(500).json(dbErrorResponse(error));
    }
});

app.get('/api/admin/employees/pending', requireAdmin, async (req, res) => {
    try {
        const [rows] = await db.execute(
            `SELECT ${EMPLOYEE_SELECT} FROM employees e
             LEFT JOIN branches b ON e.branch_id = b.id
             LEFT JOIN departments d ON e.department_id = d.id
             WHERE e.status = 'pending' ORDER BY e.id DESC`
        );
        return res.status(200).json(rows);
    } catch (error) {
        return res.status(500).json(dbErrorResponse(error));
    }
});

app.get('/api/admin/employees/:id', requireAdmin, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    try {
        const [rows] = await db.execute(
            `SELECT ${EMPLOYEE_SELECT} FROM employees e
             LEFT JOIN branches b ON e.branch_id = b.id
             LEFT JOIN departments d ON e.department_id = d.id
             WHERE e.id = ?`,
            [id]
        );
        if (!rows.length) return res.status(404).json({ message: 'الموظف غير موجود' });
        return res.status(200).json(rows[0]);
    } catch (error) {
        return res.status(500).json(dbErrorResponse(error));
    }
});

app.patch('/api/admin/employees/:id/status', requireAdmin, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const { status } = req.body;
    const allowed = ['pending', 'approved', 'rejected'];
    if (!allowed.includes(status)) {
        return res.status(400).json({ message: 'حالة غير صالحة' });
    }
    try {
        const [result] = await db.execute('UPDATE employees SET status = ? WHERE id = ?', [status, id]);
        if (result.affectedRows === 0) {
            return res.status(404).json({ message: 'الموظف غير موجود' });
        }
        const labels = { approved: 'قبول', rejected: 'رفض', pending: 'إعادة للمراجعة' };
        return res.status(200).json({ message: `تم ${labels[status]} الموظف بنجاح` });
    } catch (error) {
        console.error('status update:', error.message);
        if (error.code === 'WARN_DATA_TRUNCATED' || error.code === 'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD') {
            return res.status(500).json({
                message: 'قاعدة البيانات تحتاج ترقية — شغّل: node migrate-v3.js',
                code: error.code,
            });
        }
        return res.status(500).json(dbErrorResponse(error));
    }
});

app.patch('/api/admin/employees/:id/approve', requireAdmin, async (req, res) => {
    req.body = { status: 'approved' };
    req.params.id = req.params.id;
    const id = parseInt(req.params.id, 10);
    try {
        const [result] = await db.execute("UPDATE employees SET status = 'approved' WHERE id = ?", [id]);
        if (result.affectedRows === 0) {
            return res.status(404).json({ message: 'الموظف غير موجود' });
        }
        return res.status(200).json({ message: 'تم قبول الموظف وتفعيل حسابه بنجاح' });
    } catch (error) {
        return res.status(500).json({ message: 'حدث خطأ أثناء القبول' });
    }
});

app.get('/api/admin/attendance', requireAdmin, async (req, res) => {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
    try {
        const [rows] = await db.query(
            `SELECT a.id, a.check_in_at, a.latitude, a.longitude, a.distance_meters, a.method, a.device_id,
                    e.full_name AS employee_name, e.username, b.name AS branch_name
             FROM attendance_logs a
             JOIN employees e ON a.employee_id = e.id
             LEFT JOIN branches b ON a.branch_id = b.id
             ORDER BY a.check_in_at DESC
             LIMIT ${limit}`
        );
        return res.status(200).json(rows);
    } catch (error) {
        console.error('attendance list:', error.message);
        if (error.code === 'ER_NO_SUCH_TABLE') {
            return res.status(200).json([]);
        }
        return res.status(500).json(dbErrorResponse(error));
    }
});

app.patch('/api/admin/branches/:id/geofence', requireAdmin, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const { latitude, longitude, geofence_radius_meters } = req.body;
    if (latitude == null || longitude == null) {
        return res.status(400).json({ message: 'الإحداثيات مطلوبة' });
    }
    try {
        await db.execute(
            `UPDATE branches SET latitude = ?, longitude = ?, geofence_radius_meters = ? WHERE id = ?`,
            [latitude, longitude, geofence_radius_meters || 300, id]
        );
        return res.status(200).json({ message: 'تم تحديث نطاق الفرع الجغرافي' });
    } catch (error) {
        return res.status(500).json({ message: 'فشل تحديث Geofence' });
    }
});

// ─────────────────────────────────────────────────────────────
// إحصائيات الفروع الحية — كام حاضر / غايب في كل فرع اليوم
// ─────────────────────────────────────────────────────────────
app.get('/api/admin/branches/live', requireAdmin, async (req, res) => {
    try {
        const [rows] = await db.execute(`
            SELECT
                b.id, b.name,
                b.latitude, b.longitude, b.geofence_radius_meters,
                COUNT(DISTINCT e.id)             AS total_employees,
                COUNT(DISTINCT al.employee_id)   AS present_today,
                COUNT(DISTINCT e.id) - COUNT(DISTINCT al.employee_id) AS absent_today
            FROM branches b
            LEFT JOIN employees e
                ON e.branch_id = b.id AND e.status = 'approved'
            LEFT JOIN attendance_logs al
                ON al.employee_id = e.id AND DATE(al.check_in_at) = CURDATE()
            GROUP BY b.id, b.name, b.latitude, b.longitude, b.geofence_radius_meters
            ORDER BY b.name
        `);
        return res.status(200).json(rows);
    } catch (error) {
        console.error('branches/live:', error.message);
        if (error.code === 'ER_NO_SUCH_TABLE') return res.status(200).json([]);
        return res.status(500).json(dbErrorResponse(error));
    }
});

// ─────────────────────────────────────────────────────────────
// إضافة فرع جديد
// ─────────────────────────────────────────────────────────────
app.post('/api/admin/branches', requireAdmin, async (req, res) => {
    const { name, latitude, longitude, geofence_radius_meters } = req.body;
    if (!name || !name.trim()) {
        return res.status(400).json({ message: 'اسم الفرع مطلوب' });
    }
    try {
        const [result] = await db.execute(
            `INSERT INTO branches (name, latitude, longitude, geofence_radius_meters) VALUES (?, ?, ?, ?)`,
            [name.trim(), latitude || null, longitude || null, geofence_radius_meters || 300]
        );
        return res.status(201).json({ message: 'تم إضافة الفرع بنجاح', id: result.insertId });
    } catch (error) {
        console.error('add branch:', error.message);
        return res.status(500).json({ message: 'فشل إضافة الفرع' });
    }
});

// ─────────────────────────────────────────────────────────────
// تعديل بيانات فرع
// ─────────────────────────────────────────────────────────────
app.put('/api/admin/branches/:id', requireAdmin, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const { name, latitude, longitude, geofence_radius_meters } = req.body;
    if (!name || !name.trim()) {
        return res.status(400).json({ message: 'اسم الفرع مطلوب' });
    }
    try {
        const [result] = await db.execute(
            `UPDATE branches SET name=?, latitude=?, longitude=?, geofence_radius_meters=? WHERE id=?`,
            [name.trim(), latitude || null, longitude || null, geofence_radius_meters || 300, id]
        );
        if (result.affectedRows === 0) return res.status(404).json({ message: 'الفرع غير موجود' });
        return res.status(200).json({ message: 'تم تحديث الفرع بنجاح' });
    } catch (error) {
        return res.status(500).json({ message: 'فشل تعديل الفرع' });
    }
});

// ─────────────────────────────────────────────────────────────
// حذف فرع
// ─────────────────────────────────────────────────────────────
app.delete('/api/admin/branches/:id', requireAdmin, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    try {
        const [result] = await db.execute(`DELETE FROM branches WHERE id=?`, [id]);
        if (result.affectedRows === 0) return res.status(404).json({ message: 'الفرع غير موجود' });
        return res.status(200).json({ message: 'تم حذف الفرع بنجاح' });
    } catch (error) {
        return res.status(500).json({ message: 'فشل حذف الفرع — تأكد أنه لا يوجد موظفون مرتبطون به' });
    }
});

// ─────────────────────────────────────────────────────────────
// إضافة موظف مباشرة من الإدارة (status = approved فوراً)
// ─────────────────────────────────────────────────────────────
app.post('/api/admin/employees', requireAdmin, async (req, res) => {
    const { full_name, phone_number, national_id, username, password, job_title, branch_id, department_id } = req.body;
    if (!full_name || !phone_number || !national_id || !username || !password || !job_title) {
        return res.status(400).json({ message: 'برجاء ملء جميع الحقول المطلوبة' });
    }
    if (!/^\d{14}$/.test(String(national_id))) {
        return res.status(400).json({ message: 'رقم البطاقة يجب أن يكون 14 رقم' });
    }
    try {
        const [existing] = await db.execute(
            'SELECT id FROM employees WHERE username=? OR national_id=?',
            [username, national_id]
        );
        if (existing.length > 0) {
            return res.status(400).json({ message: 'اسم المستخدم أو رقم البطاقة مسجل مسبقاً' });
        }
        const hash = await bcrypt.hash(password, 10);
        const [result] = await db.execute(
            `INSERT INTO employees
             (full_name, phone_number, national_id, username, password_hash, job_title, branch_id, department_id, status, role)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'approved', 'employee')`,
            [
                full_name, phone_number, national_id, username, hash, job_title,
                branch_id ? parseInt(branch_id) : null,
                department_id ? parseInt(department_id) : null,
            ]
        );
        return res.status(201).json({ message: 'تم إضافة الموظف وتفعيل حسابه بنجاح', id: result.insertId });
    } catch (error) {
        console.error('admin add employee:', error.message);
        return res.status(500).json({ message: 'حدث خطأ أثناء إضافة الموظف' });
    }
});

// ─────────────────────────────────────────────────────────────
// حذف موظف
// ─────────────────────────────────────────────────────────────
app.delete('/api/admin/employees/:id', requireAdmin, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    try {
        const [result] = await db.execute(`DELETE FROM employees WHERE id=?`, [id]);
        if (result.affectedRows === 0) return res.status(404).json({ message: 'الموظف غير موجود' });
        return res.status(200).json({ message: 'تم حذف الموظف بنجاح' });
    } catch (error) {
        return res.status(500).json({ message: 'فشل حذف الموظف' });
    }
});

// ─────────────────────────────────────────────────────────────
// إرسال إشعار — للكل (employee_id=null) أو لموظف بعينه
// ─────────────────────────────────────────────────────────────
app.post('/api/admin/notifications', requireAdmin, async (req, res) => {
    const { title, body, employee_id } = req.body;
    if (!title || !body) {
        return res.status(400).json({ message: 'العنوان والنص مطلوبان' });
    }
    try {
        if (employee_id) {
            await db.execute(
                `INSERT INTO notifications (title, body, employee_id) VALUES (?, ?, ?)`,
                [title, body, parseInt(employee_id)]
            );
        } else {
            // أرسل لجميع الموظفين المعتمدين
            const [employees] = await db.execute(
                `SELECT id FROM employees WHERE status = 'approved'`
            );
            if (employees.length === 0) {
                return res.status(400).json({ message: 'لا يوجد موظفون معتمدون لإرسال الإشعار إليهم' });
            }
            const values = employees.map(e => [title, body, e.id]);
            await db.query(
                `INSERT INTO notifications (title, body, employee_id) VALUES ?`,
                [values]
            );
        }
        const target = employee_id ? 'الموظف المحدد' : 'جميع الموظفين';
        return res.status(201).json({ message: `تم إرسال الإشعار إلى ${target} بنجاح` });
    } catch (error) {
        console.error('send notification:', error.message);
        if (error.code === 'ER_NO_SUCH_TABLE') {
            return res.status(500).json({ message: 'جدول الإشعارات غير موجود — شغّل: node migrate-v4.js' });
        }
        return res.status(500).json({ message: 'فشل إرسال الإشعار' });
    }
});

// ─────────────────────────────────────────────────────────────
// جلب الإشعارات المرسلة — للوحة الإدارة
// ─────────────────────────────────────────────────────────────
app.get('/api/admin/notifications', requireAdmin, async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT n.id, n.title, n.body, n.created_at, n.is_read,
                   e.full_name AS employee_name, e.username
            FROM notifications n
            LEFT JOIN employees e ON n.employee_id = e.id
            ORDER BY n.created_at DESC
            LIMIT 200
        `);
        return res.status(200).json(rows);
    } catch (error) {
        if (error.code === 'ER_NO_SUCH_TABLE') return res.status(200).json([]);
        return res.status(500).json(dbErrorResponse(error));
    }
});

// ─────────────────────────────────────────────────────────────
// إشعارات الموظف — جلب وتحديد كمقروءة
// ─────────────────────────────────────────────────────────────
app.get('/api/notifications/my', async (req, res) => {
    const employee_id = parseInt(req.query.employee_id, 10);
    if (!employee_id) return res.status(400).json({ message: 'employee_id مطلوب' });
    try {
        const [rows] = await db.execute(
            `SELECT id, title, body, created_at, is_read
             FROM notifications
             WHERE employee_id = ?
             ORDER BY created_at DESC
             LIMIT 50`,
            [employee_id]
        );
        // mark as read
        await db.execute(
            `UPDATE notifications SET is_read = TRUE WHERE employee_id = ? AND is_read = FALSE`,
            [employee_id]
        );
        return res.status(200).json(rows);
    } catch (error) {
        if (error.code === 'ER_NO_SUCH_TABLE') return res.status(200).json([]);
        return res.status(500).json(dbErrorResponse(error));
    }
});

// ─────────────────────────────────────────────────────────────
// عداد الإشعارات غير المقروءة (badge)
// ─────────────────────────────────────────────────────────────
app.get('/api/notifications/unread-count', async (req, res) => {
    const employee_id = parseInt(req.query.employee_id, 10);
    if (!employee_id) return res.status(400).json({ message: 'employee_id مطلوب' });
    try {
        const [rows] = await db.execute(
            `SELECT COUNT(*) AS unread FROM notifications WHERE employee_id=? AND is_read=FALSE`,
            [employee_id]
        );
        return res.status(200).json({ unread: rows[0].unread });
    } catch (error) {
        return res.status(200).json({ unread: 0 });
    }
});

// ─────────────────────────────────────────────────────────────
// تفاصيل الحضور لفرع معين اليوم (من حضر / من لم يحضر)
// ─────────────────────────────────────────────────────────────
app.get('/api/admin/branches/:id/today', requireAdmin, async (req, res) => {
    const id = parseInt(req.params.id, 10);
    try {
        const [present] = await db.execute(`
            SELECT DISTINCT e.id, e.full_name, e.job_title, a.check_in_at, a.method, a.distance_meters
            FROM employees e
            JOIN attendance_logs a ON a.employee_id = e.id
            WHERE e.branch_id = ? AND e.status = 'approved' AND DATE(a.check_in_at) = CURDATE()
            ORDER BY a.check_in_at ASC
        `, [id]);
        const [absent] = await db.execute(`
            SELECT e.id, e.full_name, e.job_title
            FROM employees e
            WHERE e.branch_id = ? AND e.status = 'approved'
              AND e.id NOT IN (
                  SELECT DISTINCT employee_id FROM attendance_logs
                  WHERE DATE(check_in_at) = CURDATE()
              )
            ORDER BY e.full_name
        `, [id]);
        return res.status(200).json({ present, absent });
    } catch (error) {
        console.error('branch today:', error.message);
        return res.status(500).json(dbErrorResponse(error));
    }
});

// ─────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 5000;

async function startServer() {
    try {
        await db.testConnection();
        console.log('✅ متصل بقاعدة البيانات kayan_db');
    } catch (error) {
        console.error('❌ فشل الاتصال بقاعدة البيانات:', error.message);
    }

    app.listen(PORT, '0.0.0.0', () => {
        console.log(`🚀 السيرفر شغال على: http://0.0.0.0:${PORT}`);
        console.log(`   جدول الإشعارات: node migrate-v4.js`);
    });
}

startServer();
