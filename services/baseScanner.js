const { ethers } = require('ethers');
const fileDb = require('../config/fileDb');
const networkManager = require('../config/networkManager');

class NetworkScanner {
    constructor() {
        this.providers = {};
        this.activeNetwork = null;
        this.isScanning = false;
        this.scanInterval = null;
    }

    async initialize() {
        this.activeNetwork = await networkManager.getActiveNetwork();
        if (!this.providers[this.activeNetwork.chainId]) {
            this.providers[this.activeNetwork.chainId] = new ethers.providers.JsonRpcProvider(this.activeNetwork.rpcUrl);
        }
        console.log(`🔌 Bağlanıldı: ${this.activeNetwork.name}`);
    }

    async startScanning() {
        await this.initialize();
        this.isScanning = true;
        const settings = await fileDb.getSettings();
        const scan = async () => {
            if (!this.isScanning) return;
            try { await this.scanActiveNetwork(); } 
            catch (error) { console.log(`Tarama hatası:`, error.message); }
        };
        await scan();
        this.scanInterval = setInterval(scan, settings.scanInterval || 5000);
    }

    async scanActiveNetwork() {
        if (!this.activeNetwork) await this.initialize();
        console.log(`🔍 ${this.activeNetwork.icon} ${this.activeNetwork.name} taranıyor...`);
        await this.scanNetwork(this.activeNetwork);
    }

    async scanNetwork(network) {
        try {
            if (!network || !network.rpcUrl) return;
            if (!this.providers[network.chainId]) this.providers[network.chainId] = new ethers.providers.JsonRpcProvider(network.rpcUrl);
            const provider = this.providers[network.chainId];
            let currentBlock;
            try { currentBlock = await provider.getBlockNumber(); } catch { return; }
            for (let i = 0; i < 2; i++) {
                try {
                    const block = await provider.getBlock(currentBlock - i);
                    if (block && block.transactions) {
                        const txPromises = block.transactions.slice(0,3).map(hash => provider.getTransaction(hash).catch(() => null));
                        const transactions = await Promise.all(txPromises);
                        for (const tx of transactions) {
                            if (tx && tx.to && tx.to !== '0x0000000000000000000000000000000000000000') {
                                await this.analyzeContract(tx.to, network, provider);
                            }
                        }
                    }
                } catch { continue; }
            }
        } catch (error) { console.error(`${network?.name} scan error:`, error.message); }
    }

    async analyzeContract(contractAddress, network, provider) {
        try {
            const code = await provider.getCode(contractAddress);
            if (code === '0x' || code.length < 100) return;
            const nftInfo = await this.getNFTInfo(contractAddress, provider);
            if (nftInfo && nftInfo.isFree && nftInfo.hasLimit) {
                const nfts = await fileDb.getNFTs();
                const existing = nfts.find(n => n.contractAddress === contractAddress && n.chainId === network.chainId);
                if (!existing) {
                    await fileDb.addNFT({
                        contractAddress, name: nftInfo.name || 'Unknown NFT', mintPrice: nftInfo.mintPrice, isFree: nftInfo.isFree,
                        maxSupply: nftInfo.maxSupply, mintedSupply: nftInfo.mintedSupply, hasLimit: nftInfo.hasLimit,
                        maxPerWallet: nftInfo.maxPerWallet || '∞', chainId: network.chainId, networkName: network.name, networkIcon: network.icon
                    });
                    await fileDb.addLog({ type: 'nft_detected', message: `Yeni free NFT: ${nftInfo.name}`, details: `${network.name} - ${contractAddress.substring(0,10)}...` });
                    console.log(`✅ Yeni NFT tespit edildi: ${nftInfo.name} (${network.name})`);
                }
            }
        } catch (error) {}
    }

    async getNFTInfo(contractAddress, provider) {
        try {
            const contract = new ethers.Contract(contractAddress, [
                'function name() view returns (string)', 'function symbol() view returns (string)',
                'function mintPrice() view returns (uint256)', 'function totalSupply() view returns (uint256)',
                'function maxSupply() view returns (uint256)', 'function maxPerWallet() view returns (uint256)',
                'function maxMintPerWallet() view returns (uint256)', 'function maxMintAmount() view returns (uint256)',
                'function walletLimit() view returns (uint256)', 'function perWalletLimit() view returns (uint256)',
                'function cost() view returns (uint256)', 'function price() view returns (uint256)'
            ], provider);
            let name = 'Unknown'; try { name = await contract.name(); } catch {}
            let mintPrice = ethers.BigNumber.from(0);
            try { mintPrice = await contract.mintPrice(); } catch { try { mintPrice = await contract.cost(); } catch { try { mintPrice = await contract.price(); } catch {} } }
            let totalSupply = 0; try { totalSupply = (await contract.totalSupply()).toNumber(); } catch {}
            let maxSupply = 0; try { maxSupply = (await contract.maxSupply()).toNumber(); } catch {}
            let maxPerWallet = 0;
            try { maxPerWallet = (await contract.maxPerWallet()).toNumber(); } catch { try { maxPerWallet = (await contract.maxMintPerWallet()).toNumber(); } catch { try { maxPerWallet = (await contract.maxMintAmount()).toNumber(); } catch { try { maxPerWallet = (await contract.walletLimit()).toNumber(); } catch { try { maxPerWallet = (await contract.perWalletLimit()).toNumber(); } catch { maxPerWallet = 0; } } } } }
            const isFree = mintPrice.isZero();
            const hasLimit = maxSupply > 0;
            return { name: name || 'Unknown NFT', mintPrice: mintPrice.toString(), isFree, maxSupply, mintedSupply: totalSupply, hasLimit, maxPerWallet: maxPerWallet > 0 ? maxPerWallet.toString() : '∞' };
        } catch (error) { return null; }
    }

    async scanSingleContract(contractAddress, network, provider) {
        try {
            console.log(`🔍 Manuel kontrat taranıyor: ${contractAddress.substring(0,10)}...`);
            const nftInfo = await this.getNFTInfo(contractAddress, provider);
            if (!nftInfo) { console.log('❌ NFT bilgisi alınamadı'); return false; }
            if (nftInfo.isFree && nftInfo.hasLimit) {
                const nfts = await fileDb.getNFTs();
                const existing = nfts.find(n => n.contractAddress === contractAddress && n.chainId === network.chainId);
                if (!existing) {
                    await fileDb.addNFT({
                        contractAddress: contractAddress.toLowerCase(), name: nftInfo.name || 'Manuel NFT', mintPrice: nftInfo.mintPrice,
                        isFree: nftInfo.isFree, maxSupply: nftInfo.maxSupply, mintedSupply: nftInfo.mintedSupply, hasLimit: nftInfo.hasLimit,
                        maxPerWallet: nftInfo.maxPerWallet || '∞', chainId: network.chainId, networkName: network.name, networkIcon: network.icon, source: 'manual'
                    });
                    await fileDb.addLog({ type: 'nft_detected', message: `Manuel NFT eklendi: ${nftInfo.name}`, details: `${network.name} - ${contractAddress.substring(0,10)}...` });
                    return true;
                }
            }
            return false;
        } catch (error) { console.error('Manuel kontrat tarama hatası:', error.message); return false; }
    }

    stopScanning() {
        this.isScanning = false;
        if (this.scanInterval) { clearInterval(this.scanInterval); this.scanInterval = null; }
    }
}

module.exports = new NetworkScanner();