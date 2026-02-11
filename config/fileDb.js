const fs = require('fs-extra');
const path = require('path');
const CryptoJS = require('crypto-js');

class FileDb {
    constructor() {
        this.dataDir = path.join(__dirname, '../data');
        this.encryptionKey = process.env.ENCRYPTION_KEY || 'default-encryption-key-32-karakter!!!!';
    }

    async init() {
        try {
            await fs.ensureDir(this.dataDir);
            
            const files = ['settings.json', 'wallets.json', 'nfts.json', 'logs.json', 'networks.json', 'reports.json', 'manual-contracts.json', 'custom-tokens.json'];
            for (const file of files) {
                const filePath = path.join(this.dataDir, file);
                if (!await fs.pathExists(filePath)) {
                    await fs.writeJson(filePath, this.getDefaultData(file));
                }
            }
            return true;
        } catch (error) {
            console.error('FileDb init error:', error);
            return false;
        }
    }

    getDefaultData(file) {
        switch(file) {
            case 'settings.json':
                return {
                    password: '',
                    maxGasPrice: 50,
                    isScanning: false,
                    isMinting: false,
                    autoStopHighGas: true,
                    scanInterval: 5000,
                    multiChainMint: false,
                    reportRetention: 7,
                    updatedAt: new Date().toISOString()
                };
            case 'wallets.json':
                return [];
            case 'nfts.json':
                return [];
            case 'logs.json':
                return [];
            case 'networks.json':
                return [];
            case 'reports.json':
                return [];
            case 'manual-contracts.json':
                return [];
            case 'custom-tokens.json':
                return [];
            default:
                return {};
        }
    }

    encrypt(text) {
        if (!text) return text;
        try {
            return CryptoJS.AES.encrypt(text, this.encryptionKey).toString();
        } catch {
            return text;
        }
    }

    decrypt(encryptedText) {
        if (!encryptedText) return encryptedText;
        try {
            const bytes = CryptoJS.AES.decrypt(encryptedText, this.encryptionKey);
            return bytes.toString(CryptoJS.enc.Utf8);
        } catch {
            return encryptedText;
        }
    }

    async read(file) {
        try {
            const filePath = path.join(this.dataDir, file);
            if (await fs.pathExists(filePath)) {
                return await fs.readJson(filePath);
            }
            return this.getDefaultData(file);
        } catch {
            return this.getDefaultData(file);
        }
    }

    async write(file, data) {
        try {
            const filePath = path.join(this.dataDir, file);
            await fs.writeJson(filePath, data, { spaces: 2 });
            return data;
        } catch (error) {
            console.error(`Write error ${file}:`, error.message);
            return data;
        }
    }

    async getSettings() {
        return await this.read('settings.json');
    }

    async updateSettings(newSettings) {
        const settings = await this.getSettings();
        Object.assign(settings, newSettings, { updatedAt: new Date().toISOString() });
        await this.write('settings.json', settings);
        return settings;
    }

    async getWallets() {
        const wallets = await this.read('wallets.json');
        return wallets.map(w => ({
            ...w,
            privateKey: this.decrypt(w.privateKey)
        }));
    }

    async addWallet(walletData) {
        const wallets = await this.read('wallets.json');
        const walletCount = wallets.length + 1;
        
        const newWallet = {
            ...walletData,
            privateKey: this.encrypt(walletData.privateKey),
            _id: Date.now().toString() + Math.random().toString(36).substr(2, 5),
            name: walletData.name || `Cüzdan ${walletCount}`,
            mintCount: 0,
            mintHistory: [],
            createdAt: new Date().toISOString(),
            isActive: true,
            lastTransferTx: '',
            lastTransferAt: null,
            lastCollectionTx: '',
            lastCollectionAt: null
        };
        wallets.push(newWallet);
        await this.write('wallets.json', wallets);
        return wallets;
    }

    async updateWallet(id, updates) {
        const wallets = await this.read('wallets.json');
        const index = wallets.findIndex(w => w._id === id);
        if (index !== -1) {
            if (updates.privateKey) {
                updates.privateKey = this.encrypt(updates.privateKey);
            }
            wallets[index] = { ...wallets[index], ...updates };
            await this.write('wallets.json', wallets);
        }
        return wallets;
    }

    async deleteWallet(id) {
        const wallets = await this.read('wallets.json');
        const filtered = wallets.filter(w => w._id !== id);
        await this.write('wallets.json', filtered);
        return filtered;
    }

    async getNFTs() {
        return await this.read('nfts.json');
    }

    async addNFT(nftData) {
        const nfts = await this.read('nfts.json');
        const newNFT = {
            ...nftData,
            _id: Date.now().toString() + Math.random().toString(36).substr(2, 5),
            detectedAt: new Date().toISOString(),
            status: 'detected',
            mintAttempts: 0,
            mintHistory: [],
            mintedPerWallet: 0,
            maxPerWallet: nftData.maxPerWallet || '∞'
        };
        nfts.push(newNFT);
        
        if (nfts.length > 500) {
            nfts.splice(0, nfts.length - 500);
        }
        
        await this.write('nfts.json', nfts);
        return nfts;
    }

    async updateNFT(id, updates) {
        const nfts = await this.read('nfts.json');
        const index = nfts.findIndex(n => n._id === id);
        if (index !== -1) {
            nfts[index] = { ...nfts[index], ...updates };
            await this.write('nfts.json', nfts);
        }
        return nfts;
    }

    async readNetworks() {
        return await this.read('networks.json');
    }

    async writeNetworks(networks) {
        await this.write('networks.json', networks);
        return networks;
    }

    async addLog(logData) {
        const logs = await this.read('logs.json');
        logs.push({
            ...logData,
            _id: Date.now().toString() + Math.random().toString(36).substr(2, 5),
            timestamp: new Date().toISOString()
        });
        
        if (logs.length > 1000) {
            logs.splice(0, logs.length - 1000);
        }
        
        await this.write('logs.json', logs);
        return logs;
    }

    async getLogs(limit = 100) {
        const logs = await this.read('logs.json');
        return logs.slice(-limit).reverse();
    }

    async addReport(reportData) {
        const reports = await this.read('reports.json');
        reports.push(reportData);
        
        const settings = await this.getSettings();
        const retention = settings.reportRetention || 7;
        const cutoffDate = new Date();
        cutoffDate.setDate(cutoffDate.getDate() - retention);
        
        const filtered = reports.filter(r => new Date(r.generatedAt) > cutoffDate);
        await this.write('reports.json', filtered);
        return filtered;
    }

    async getReports(limit = 30) {
        const reports = await this.read('reports.json');
        return reports.slice(-limit).reverse();
    }
}

module.exports = new FileDb();