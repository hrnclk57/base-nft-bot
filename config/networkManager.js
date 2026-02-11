const fileDb = require('./fileDb');
const { ethers } = require('ethers');

class NetworkManager {
    constructor() {
        this.networkTemplates = [
            {
                id: 'base',
                name: 'Base',
                chainId: 8453,
                rpcUrl: 'https://mainnet.base.org',
                explorerApi: 'https://api.basescan.org/api',
                apiKey: '',
                currency: 'ETH',
                blockTime: 2,
                color: '#0052FF',
                icon: '🔵',
                isDefault: true,
                testnet: false,
                popular: true
            },
            {
                id: 'ethereum',
                name: 'Ethereum',
                chainId: 1,
                rpcUrl: 'https://eth.llamarpc.com',
                explorerApi: 'https://api.etherscan.io/api',
                apiKey: '',
                currency: 'ETH',
                blockTime: 12,
                color: '#627EEA',
                icon: '💎',
                isDefault: true,
                testnet: false,
                popular: true
            },
            {
                id: 'polygon',
                name: 'Polygon',
                chainId: 137,
                rpcUrl: 'https://polygon-rpc.com',
                explorerApi: 'https://api.polygonscan.com/api',
                apiKey: '',
                currency: 'MATIC',
                blockTime: 2,
                color: '#8247E5',
                icon: '🟣',
                isDefault: true,
                testnet: false,
                popular: true
            },
            {
                id: 'bsc',
                name: 'BSC',
                chainId: 56,
                rpcUrl: 'https://bsc-dataseed.binance.org',
                explorerApi: 'https://api.bscscan.com/api',
                apiKey: '',
                currency: 'BNB',
                blockTime: 3,
                color: '#F3BA2F',
                icon: '🟡',
                isDefault: true,
                testnet: false,
                popular: true
            }
        ];
    }

    async initDefaultNetworks() {
        try {
            const networks = await fileDb.readNetworks();
            if (!networks || networks.length === 0) {
                const defaultNetworks = this.networkTemplates.map((template, index) => ({
                    ...template,
                    id: template.id,
                    isActive: index === 0,
                    addedAt: new Date().toISOString()
                }));
                await fileDb.writeNetworks(defaultNetworks);
            }
            return true;
        } catch (error) {
            console.error('Init networks error:', error);
            return false;
        }
    }

    async getAllNetworks() {
        return await fileDb.readNetworks();
    }

    async getActiveNetwork() {
        const networks = await this.getAllNetworks();
        return networks.find(n => n.isActive) || networks[0] || this.networkTemplates[0];
    }

    async addNetwork(networkData) {
        const networks = await this.getAllNetworks();
        
        const id = networkData.name.toLowerCase()
            .replace(/\s+/g, '-')
            .replace(/[^a-z0-9-]/g, '') + '-' + Date.now();
        
        const newNetwork = {
            id,
            name: networkData.name,
            chainId: parseInt(networkData.chainId),
            rpcUrl: networkData.rpcUrl,
            explorerApi: networkData.explorerApi || '',
            apiKey: networkData.apiKey || '',
            currency: networkData.currency || 'ETH',
            blockTime: parseFloat(networkData.blockTime) || 2,
            color: networkData.color || '#808080',
            icon: networkData.icon || '🔧',
            isActive: false,
            isDefault: false,
            testnet: networkData.testnet === 'on',
            popular: false,
            addedAt: new Date().toISOString()
        };
        
        networks.push(newNetwork);
        await fileDb.writeNetworks(networks);
        return newNetwork;
    }

    async addNetworkFromTemplate(templateId) {
        const networks = await this.getAllNetworks();
        const template = this.networkTemplates.find(t => t.id === templateId);
        if (!template) return null;
        const exists = networks.find(n => n.chainId === template.chainId);
        if (exists) return exists;
        const newNetwork = {
            ...template,
            id: template.id + '-' + Date.now(),
            isActive: false,
            isDefault: true,
            addedAt: new Date().toISOString()
        };
        networks.push(newNetwork);
        await fileDb.writeNetworks(networks);
        return newNetwork;
    }

    async setActiveNetwork(id) {
        const networks = await this.getAllNetworks();
        let found = false;
        networks.forEach(n => n.isActive = false);
        const network = networks.find(n => n.id === id);
        if (network) {
            network.isActive = true;
            found = true;
            await fileDb.writeNetworks(networks);
        }
        if (!found) throw new Error('Ağ bulunamadı!');
        return network;
    }

    async deleteNetwork(id) {
        const networks = await this.getAllNetworks();
        const network = networks.find(n => n.id === id);
        if (!network) throw new Error('Ağ bulunamadı!');
        if (network.isDefault) throw new Error('Varsayılan ağlar silinemez!');
        if (network.isActive) throw new Error('Aktif ağ silinemez!');
        const filtered = networks.filter(n => n.id !== id);
        await fileDb.writeNetworks(filtered);
        return filtered;
    }

    async testNetwork(rpcUrl, expectedChainId) {
        try {
            const provider = new ethers.providers.JsonRpcProvider(rpcUrl);
            const network = await provider.getNetwork();
            const blockNumber = await provider.getBlockNumber();
            if (expectedChainId && network.chainId !== parseInt(expectedChainId)) {
                return { success: false, error: `Chain ID uyuşmazlığı!` };
            }
            return { success: true, chainId: network.chainId, name: network.name || 'Unknown', blockNumber };
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    getNetworkTemplates() {
        return this.networkTemplates;
    }
}

module.exports = new NetworkManager();