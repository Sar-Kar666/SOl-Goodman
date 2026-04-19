import {
  address,
  appendTransactionMessageInstructions,
  createTransactionMessage,
  generateKeyPairSigner,
  getSignatureFromTransaction,
  pipe,
  sendAndConfirmTransactionFactory,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  createKeyPairSignerFromPrivateKeyBytes,
  getBase64Codec,
} from "@solana/kit";
import { getCreateAccountInstruction } from "@solana-program/system";
import {
  getMintSize,
  TOKEN_PROGRAM_ADDRESS,
  getInitializeMintInstruction,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getMintToInstruction,
} from "@solana-program/token";
import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";

const rpc_url = "https://devnet.helius-rpc.com/?api-key=e55c20c5-84b8-4619-82fd-431587439533";
const rpc = createSolanaRpc(rpc_url);
const rpcSubscriptions = createSolanaRpcSubscriptions(
  "wss://devnet.helius-rpc.com/?api-key=e55c20c5-84b8-4619-82fd-431587439533"
);

export async function mintTokenForUser(
  privateKeyRaw: string,
  userPublicKey: string,
  options: { decimals?: number; supply?: number; name?: string } = {}
) {
  // Recreate signer from stored private key (same pattern as your handleTransaction)
  const base64Codec = getBase64Codec();
  const privateKeyBytes = base64Codec.encode(privateKeyRaw).slice(0, 32);
  const payer = await createKeyPairSignerFromPrivateKeyBytes(privateKeyBytes);

  const decimals = options.decimals ?? 0;
  const supply = options.supply ?? 1_000_000;

  // 1. Generate a new random keypair for the Mint account
  const mint = await generateKeyPairSigner();

  // 2. Get mint account size and rent
  const mintSize = getMintSize();
  const [mintRent, latestBlockhash] = await Promise.all([
    rpc.getMinimumBalanceForRentExemption(BigInt(mintSize)).send(),
    rpc.getLatestBlockhash().send().then((r) => r.value),
  ]);

  // 3. Find the user's ATA address for this mint
  const [userAta] = await findAssociatedTokenPda({
    mint: mint.address,
    owner: address(userPublicKey),
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });

  // 4. Build all instructions
  const createAccountIx = getCreateAccountInstruction({
    payer,
    newAccount: mint,
    space: mintSize,
    lamports: mintRent,
    programAddress: TOKEN_PROGRAM_ADDRESS,
  });

  const initializeMintIx = getInitializeMintInstruction({
    mint: mint.address,
    decimals,
    mintAuthority: payer.address,
    freezeAuthority: payer.address,
  });

  // Creates ATA only if it doesn't already exist (idempotent = safe)
  const createAtaIx = getCreateAssociatedTokenIdempotentInstruction({
    payer,
    owner: address(userPublicKey),
    mint: mint.address,
    ata: userAta,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });

  const mintToIx = getMintToInstruction({
    mint: mint.address,
    token: userAta,
    mintAuthority: payer,
    amount: BigInt(supply * 10 ** decimals),
  });

  // 5. Build and send transaction with all 4 instructions
  const transactionMessage = pipe(
    createTransactionMessage({ version: 0 }),
    (tx) => setTransactionMessageFeePayerSigner(payer, tx),
    (tx) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, tx),
    (tx) =>
      appendTransactionMessageInstructions(
        [createAccountIx, initializeMintIx, createAtaIx, mintToIx],
        tx
      )
  );

  const signedTx = await signTransactionMessageWithSigners(transactionMessage);
  await sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions })(
    signedTx as any,
    { commitment: "confirmed" }
  );

  return {
    signature: getSignatureFromTransaction(signedTx),
    mintAddress: mint.address,
    ataAddress: userAta,
  };
}