import * as bip39 from "bip39";
import { Keypair } from "@solana/web3.js";
import { derivePath } from "ed25519-hd-key";


export function generateNewWallet(){
 const mnemonic = bip39.generateMnemonic(); // Generates a 12-word phrase
console.log("Mnemonic:", mnemonic);

// 2. Generate Seed from Mnemonic
const seed = bip39.mnemonicToSeedSync(mnemonic);

// 3. Derive Keypair (using default derivation path)
const path = `m/44'/501'/0'/0'`;
const keypair = Keypair.fromSeed(derivePath(path, seed.toString("hex")).key);

 const publicKey=keypair.publicKey.toBase58();
 const privateKey =keypair.secretKey.toBase64();



 return {mnemonic,publicKey,privateKey};

}


