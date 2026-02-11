const express = require('express');
const router = express.Router();
const fileDb = require('../config/fileDb');
const bcrypt = require('bcryptjs');

router.get('/', (req, res) => {
    if (req.session.authenticated) {
        return res.redirect('/admin/dashboard');
    }
    res.render('login', { error: null });
});

router.post('/login', async (req, res) => {
    const { password } = req.body;
    try {
        const settings = await fileDb.getSettings();
        const isValid = await bcrypt.compare(password, settings.password);
        if (isValid) {
            req.session.authenticated = true;
            res.redirect('/admin/dashboard');
        } else {
            res.render('login', { error: 'Geçersiz şifre!' });
        }
    } catch (error) {
        res.render('login', { error: 'Giriş başarısız' });
    }
});

router.get('/logout', (req, res) => {
    req.session.destroy();
    res.redirect('/');
});

module.exports = router;