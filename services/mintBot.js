const { ethers } = require('ethers');
const fileDb = require('../config/fileDb');
const networkManager = require('../config/networkManager');

class MintBot {
    constructor() {
        this.providers = {};
        this.isMinting = false;
        this.mintInterval = null;
        this.priceHistory = {};
    }

    async startMinting() {
        this.isMinting = true;
        const settings = await fileDb.getSettings();
        const mint = async () => {
            if (!this.isMinting) return;
            try { await this.mintActiveNetwork(); } 
            catch (error) { console.error('Mint hatası:', error); }
        };
        await mint();
        this.mintInterval = setInterval(mint, 15000);
    }

    async getProvider(network) {
        if (!this.providers[network.chainId]) this.providers[network.chainId] = new ethers.providers.JsonRpcProvider(network.rpcUrl);
        return this.providers[network.chainId];
    }

    async mintActiveNetwork() {
        const activeNetwork = await networkManager.getActiveNetwork();
        const provider = await this.getProvider(activeNetwork);
        await this.mintNetwork(activeNetwork, provider);
    }

    async mintNetwork(network, provider) {
        const nfts = await fileDb.getNFTs();
        const pendingNFTs = nfts.filter(n => n.status === 'detected' && n.isFree === true && n.hasLimit === true && n.chainId === network.chainId).slice(0,3);
        for (const nft of pendingNFTs) await this.mintNFT(nft, network, provider);
    }

    async mintNFT(nft, network, provider) {
        try {
            const wallets = await fileDb.getWallets();
            const activeWallets = wallets.filter(w => w.isActive);
            if (activeWallets.length === 0) return;
            const nftKey = `${network.chainId}-${nft.contractAddress}`;
            const currentPrice = await this.checkMintPrice(nft.contractAddress, provider);
            if (this.priceHistory[nftKey] === '0' && currentPrice !== '0' && currentPrice !== '0.0') {
                console.log(`💰 ${nft.name} artık ÜCRETLİ! Mint durduruluyor.`);
                await fileDb.updateNFT(nft._id, { status: 'paid', isFree: false, mintPrice: currentPrice, paidAt: new Date().toISOString() });
                await fileDb.addLog({ type: 'nft_paid', message: `NFT ücretli oldu: ${nft.name}`, details: `${network.name} - ${currentPrice} ETH` });
                return;
            }
            this.priceHistory[nftKey] = currentPrice;
            if (currentPrice !== '0' && currentPrice !== '0.0') return;
            await fileDb.updateNFT(nft._id, { status: 'minting' });
            for (const walletData of activeWallets) {
                try {
                    const wallet = new ethers.Wallet(walletData.privateKey, provider);
                    const contract = new ethers.Contract(nft.contractAddress, ['function mint() payable','function mint(uint256 quantity) payable','function mint(address to) payable','function claim() payable'], wallet);
                    let tx;
                    try { tx = await contract.mint(wallet.address, { value: 0, gasLimit: 500000, gasPrice: await provider.getGasPrice() }); }
                    catch { try { tx = await contract.mint({ value: 0, gasLimit: 500000, gasPrice: await provider.getGasPrice() }); }
                    catch { tx = await contract.claim({ value: 0, gasLimit: 500000, gasPrice: await provider.getGasPrice() }); } }
                    await tx.wait();
                    const currentGas = await this.getCurrentGasPrice(provider);
                    const mintCount = (walletData.mintCount || 0) + 1;
                    await fileDb.updateWallet(walletData._id, { mintCount, lastMint: new Date().toISOString(), lastMintTx: tx.hash });
                    const mintHistory = nft.mintHistory || [];
                    mintHistory.push({ wallet: wallet.address, txHash: tx.hash, timestamp: new Date().toISOString(), network: network.name, gasPrice: currentGas });
                    await fileDb.updateNFT(nft._id, { status: 'completed', mintedSupply: (nft.mintedSupply || 0) + 1, mintedPerWallet: (parseInt(nft.mintedPerWallet) || 0) + 1, mintHistory });
                    await fileDb.addLog({ type: 'mint_success', message: `✅ ${nft.name} mintlendi`, details: `${network.name} - ${tx.hash.substring(0,10)}...` });
                    break;
                } catch (error) { console.log(`Mint hatası:`, error.message); continue; }
            }
        } catch (error) { await fileDb.updateNFT(nft._id, { status: 'failed', failReason: error.message }); }
    }

    async checkMintPrice(contractAddress, provider) {
        try {
            const contract = new ethers.Contract(contractAddress, ['function mintPrice() view returns (uint256)','function cost() view returns (uint256)','function price() view returns (uint256)'], provider);
            let mintPrice = ethers.BigNumber.from(0);
            try { mintPrice = await contract.mintPrice(); } catch { try { mintPrice = await contract.cost(); } catch { try { mintPrice = await contract.price(); } catch { return '0'; } } }
            return ethers.utils.formatEther(mintPrice);
        } catch { return '0'; }
    }

    async getCurrentGasPrice(provider) {
        try {
            if (!provider) { const activeNetwork = await networkManager.getActiveNetwork(); provider = await this.getProvider(activeNetwork); }
            const feeData = await provider.getFeeData();
            return parseFloat(ethers.utils.formatUnits(feeData.gasPrice, 'gwei'));
        } catch { return 0; }
    }

    stopMinting() {
        this.isMinting = false;
        if (this.mintInterval) { clearInterval(this.mintInterval); this.mintInterval = null; }
    }
}

module.exports = new MintBot();