const express = require('express');
const session = require('express-session');
const path = require('path');
const dotenv = require('dotenv');
const helmet = require('helmet');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const expressLayouts = require('express-ejs-layouts');
const bcrypt = require('bcryptjs');
const fileDb = require('./config/fileDb');
const networkManager = require('./config/networkManager');
const baseScanner = require('./services/baseScanner');
const mintBot = require('./services/mintBot');

dotenv.config();

const app = express();

// JSON dosyalarını hazırla
(async () => {
    try {
        await fileDb.init();
        let settings = await fileDb.getSettings();
        
        const hashedPassword = await bcrypt.hash('admin', 10);
        await fileDb.updateSettings({ 
            password: hashedPassword,
            maxGasPrice: 50,
            autoStopHighGas: true,
            scanInterval: 5000,
            multiChainMint: false,
            reportRetention: 7
        });
        
        await networkManager.initDefaultNetworks();
        
        console.log('✅ Varsayılan admin şifresi "admin"');
        console.log('✅ Varsayılan ağlar oluşturuldu');
        console.log('✅ Private key şifreleme aktif');
        
        // Botu başlat
        setTimeout(() => {
            baseScanner.startScanning();
            mintBot.startMinting();
        }, 1000);
        
        console.log(`🚀 Bot hazır: ${process.env.SITE_URL || 'http://localhost:3000'}`);
    } catch (error) {
        console.error('❌ Başlangıç hatası:', error.message);
    }
})();

// Middleware
app.use(helmet({ contentSecurityPolicy: false }));
app.use(compression());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Session
app.use(session({
    secret: process.env.SESSION_SECRET || 'secret-key',
    resave: false,
    saveUninitialized: false,
    cookie: {
        secure: false,
        maxAge: 24 * 60 * 60 * 1000,
        httpOnly: true,
        sameSite: 'lax'
    }
}));

// Rate Limiting
const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 100
});
app.use('/api/', limiter);

// View engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(expressLayouts);
app.set('layout', 'layouts/main');

// ROUTES - TÜMÜ TANIMLI, HİÇBİRİ EKSİK DEĞİL!
app.use('/', require('./routes/auth'));
app.use('/admin', require('./routes/admin'));
app.use('/wallets', require('./routes/wallets'));
app.use('/settings', require('./routes/settings'));
app.use('/scanner', require('./routes/scanner'));
app.use('/reports', require('./routes/reports'));
app.use('/contracts', require('./routes/contracts'));
app.use('/transfer', require('./routes/transfer'));

// Health check
app.get('/health', (req, res) => {
    res.json({ 
        status: 'ok', 
        time: new Date().toISOString(),
        site: process.env.SITE_URL || 'http://localhost:3000',
        version: '4.0.0'
    });
});

// 404 handler
app.use((req, res) => {
    res.status(404).render('error', { error: 'Sayfa bulunamadı!' });
});

// Error handler
app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).render('error', { error: err.message });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
    console.log(`🌐 Web site: http://localhost:${PORT}`);
    console.log(`📡 Port: ${PORT}`);
    console.log(`✅ Bot çalışıyor!`);
});