import express from "express";
import { Telegraf, Markup } from "telegraf";
import * as dotenv from "dotenv";
import { prisma } from "./lib/prisma";
import { generateNewWallet } from "./keygen";
import { getSetAuthorityInstruction, AuthorityType } from "@solana-program/token";
import {
  airdropFactory,
  appendTransactionMessageInstructions,
  createSolanaRpc,
  createSolanaRpcSubscriptions,
  createTransactionMessage,
  generateKeyPairSigner,
  getSignatureFromTransaction,
  lamports,address,
  pipe,
  sendAndConfirmTransactionFactory,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type TransactionWithBlockhashLifetime
} from "@solana/kit";

import { 
  createKeyPairSignerFromPrivateKeyBytes, 

  getBase64Codec,

  isAddress
} from "@solana/kit";
import { getTransferSolInstruction } from "@solana-program/system";

import { session } from "telegraf";
import { mintTokenForUser } from "./token";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
// Add this after initializing 'bot'


interface MySession {
  step?: 
    | 'idle' 
    | 'waiting_for_address' 
    | 'waiting_for_amount'
    | 'waiting_for_token_name'
    | 'waiting_for_token_decimals'
    | 'waiting_for_token_supply'
    | "waiting_for_buy_mint"
    | "waiting_for_buy_amount";   
  recipient?: string;
  amount?: number;
  // Token creation params
  tokenName?: string;
  tokenDecimals?: number;
  tokenSupply?: number;
  buyMint?: string;
  buyAmount?: number; 
}

dotenv.config();

const { BOT_TOKEN, WEB_DOMAIN, PORT = 3000 } = process.env;
const rpc_url = "https://devnet.helius-rpc.com/?api-key=e55c20c5-84b8-4619-82fd-431587439533";
const rpc = createSolanaRpc(rpc_url);
const rpcSubscriptions = createSolanaRpcSubscriptions("ws://devnet.helius-rpc.com/?api-key=e55c20c5-84b8-4619-82fd-431587439533");

if (!BOT_TOKEN || !WEB_DOMAIN) {
  throw new Error("Missing BOT_TOKEN or WEB_DOMAIN in .env");
}

const bot = new Telegraf(BOT_TOKEN);
const app = express();
bot.use(session());

const messageUI = async (user:any)=>{
  const publicKey = address(user.publicKey);
  const sol = await rpc.getBalance(publicKey).send();
  const balanceSol = Number(sol.value) / 1_000_000_000;

  const text = `
🚀 *Current Wallet*

*Address:* \`${user.publicKey}\`
*Balance:* \`${balanceSol} SOL\`

Tap to copy address and send SOL to deposit.

*Network:* Solana Devnet (Simulated)
  `.trim();


    const options= Markup.inlineKeyboard([
    [
      Markup.button.url("View on Solexplorer↗️", `https://explorer.solana.com/address/${user.publicKey}?cluster=devnet`),
      Markup.button.callback("Close ❌", "close_menu")
    ],
    [
      Markup.button.callback("History", "transactions"),
      Markup.button.callback("Send SOL 💸", "initiate_send")
    ],
    [
      Markup.button.callback("Export Seed Phrase", "export_seed"),
       Markup.button.callback("🪙 Tokens", "tokens_menu"), 
     
    ],[
       Markup.button.callback("Refresh 🔄", "refresh_wallet")
    ]
  ]);

  return {text,options};

}
bot.action("tokens_menu", async (ctx: any) => {
  await ctx.answerCbQuery();
  await ctx.reply(
    "🪙 *Token Center*\n\nWhat would you like to do?",
    {
      parse_mode: "Markdown",
      ...Markup.inlineKeyboard([
        [
          Markup.button.callback("🛠 Launch Token", "create_token"),
          Markup.button.callback("💰 Buy Token", "buy_token"),
        ],
        [
          Markup.button.callback("📊 My Tokens", "my_tokens"),
          Markup.button.callback("🔥 Burn Token", "burn_token"),
        ],
        [
          Markup.button.callback("⬅️ Back", "back_to_wallet"),
        ],
      ]),
    }
  );
});

bot.action("buy_token", async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.reply("💰 Buy Token feature coming soon!");
});



bot.action("burn_token", async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.reply("🔥 Burn Token feature coming soon!");
});

bot.action("back_to_wallet", async (ctx: any) => {
  await ctx.answerCbQuery();
  if (!ctx.chat) return;
  const user = await prisma.user.findUnique({ where: { chatId: ctx.chat.id.toString() } });
  if (!user) return;
  const { text, options } = await messageUI(user);
  await ctx.deleteMessage().catch(() => {});
  await ctx.replyWithMarkdown(text, options);
});

bot.start(async (ctx)=>{
  const chatId = ctx.chat.id.toString();

   try {
    let user = await prisma.user.findUnique({ where: { chatId } });
    if (!user) {
      const { mnemonic, privateKey, publicKey, } = generateNewWallet();
      user = await prisma.user.create({
        data: {
          chatId,
          publicKey,
          privateKey,
          mnemonics: mnemonic,
          balance: 0
        }
      });
    }
    const {text,options } = await messageUI(user);
    return await ctx.replyWithMarkdown(text,options);
  } catch (e) {
    console.error("Database Error:", e);
    ctx.reply("System error: Could not initialize your wallet.");
  }
})



bot.command("wallet", async (ctx) => {
  const user = await prisma.user.findUnique({ where: { chatId: ctx.chat.id.toString() } });
  if (!user) return ctx.reply("Please run /start first.");
  const { text, options} = await messageUI(user);
  return await ctx.replyWithMarkdown(text,options);
});


bot.action("export_seed", async (ctx) => {
  // 1. Immediate acknowledgment to stop the button spinner
  await ctx.answerCbQuery();

  // 2. Guard against undefined chat (Fixes the TS error)
  if (!ctx.chat) return;

  try {
    const user = await prisma.user.findUnique({ 
      where: { chatId: ctx.chat.id.toString() } 
    });

    if (!user) {
      return ctx.reply("Please run /start first to create a wallet.");
    }

    // 3. Send the sensitive info
    await ctx.reply("🔑 *Your Seed Phrase (Keep this secret!):*", { parse_mode: "Markdown" });
    return await ctx.reply(`\`${user.mnemonics}\``, { parse_mode: "Markdown" });
    
  } catch (error) {
    console.error("Export Error:", error);
    return ctx.reply("An error occurred while retrieving your seed phrase.");
  }
});


bot.action("refresh_wallet", async (ctx) => {
  // 1. Safety check for chat context
  if (!ctx.chat || !ctx.from) return;

  try {
    // 2. Get fresh data from DB
    const user = await prisma.user.findUnique({ 
      where: { chatId: ctx.chat.id.toString() } 
    });

    if (!user) {
      return ctx.answerCbQuery("User not found. Run /start again.");
    }

    // 3. Generate the UI (this calls the RPC for the latest balance)
    const { text, options } = await messageUI(user);
    // 4. THE MAGIC: Delete the old message and send a fresh one
    // This bypasses the "Message is not modified" error
    await ctx.deleteMessage().catch(() => {}); // catch ignore if already deleted
    
    await ctx.replyWithMarkdown(text, {
      ...options,
      link_preview_options: { is_disabled: true }
    });

    await ctx.answerCbQuery("Wallet Updated! 🔄");

  } catch (error) {
    console.error("Refresh Error:", error);
    await ctx.answerCbQuery("Error refreshing. Try again.");
  }
});

bot.action("transactions", async (ctx) => {
  await ctx.answerCbQuery("Fetching history...");
  
  const user = await prisma.user.findUnique({ where: { chatId: ctx.chat?.id.toString() } });
  if (!user) return;

  // Typecasting is faster for constants, address() is better for user input
  const addr = address(user?.publicKey);

  try {
    const signatures = await rpc
      .getSignaturesForAddress(addr, { limit: 5 }) // Increased limit to see more
      .send();

    if (signatures.length === 0) {
      console.log("No transactions found for this address.");
      return;
    }

    // 1. Destructure and format each signature into a line of text
    const historyText = signatures.map((tx, index) => {
      // Destructuring the properties from the transaction object
      const { signature, blockTime, err } = tx;

      // Convert Unix timestamp to a readable string (if it exists)
      const date = blockTime 
        ? new Date(Number(blockTime) * 1000).toLocaleDateString() 
        : "Pending";

      // Use an emoji for status
      const statusIcon = err ? "❌" : "✅";

      // Shorten the signature for better display: "abcd...wxyz"
      const shortSig = `${signature.slice(0, 4)}...${signature.slice(-4)}`;
      
      // Create a clickable link for the Solana Explorer
      const explorerLink = `[${shortSig}](https://explorer.solana.com/tx/${signature}?cluster=devnet)`;

      return `${index + 1}. ${statusIcon} ${explorerLink} — ${date}`;
    }).join("\n"); // Combine the lines with a newline character

    // 2. Send the formatted string
    await ctx.reply(`📜 *Recent Activity:*\n\n${historyText}`, { 
      parse_mode: "Markdown",
      // New way to handle link previews in Telegraf v4
      link_preview_options: {
        is_disabled: true
      }
    });
    console.log("Found signatures:", signatures.map(s => s.signature));
  } catch (error) {
    console.error("RPC Error:", error);
  }
});

// 1. User clicks "Send SOL" button or types /send
bot.action("initiate_send", async (ctx: any) => {
  await ctx.answerCbQuery();
  ctx.session = { step: 'waiting_for_address' }; // Update state
  await ctx.reply("💬 Please paste the *Recipient's Solana Address*:", { parse_mode: "Markdown" });
});

// 2. Catch ALL text messages and process them based on the current step
bot.on("text", async (ctx: any) => {
  const session = ctx.session as MySession;

  // --- Existing SOL send flow ---
  if (session?.step === 'waiting_for_address') {
    const input = ctx.message.text.trim();
    if (!isAddress(input)) {
      return ctx.reply("❌ Invalid address. Please try again:");
    }
    ctx.session.recipient = input;
    ctx.session.step = 'waiting_for_amount';
    return ctx.reply(`✅ Address saved.\n\nHow much *SOL* do you want to send?`, { parse_mode: "Markdown" });
  }

  if (session?.step === 'waiting_for_amount') {
    const amountNum = parseFloat(ctx.message.text);
    if (isNaN(amountNum) || amountNum <= 0) {
      return ctx.reply("❌ Please enter a valid number (e.g., 0.1):");
    }
    const recipient = ctx.session.recipient;
    ctx.session.step = 'idle';
    await handleTransaction(ctx, recipient!, amountNum);
  }

  // --- Token creation flow ---
  if (session?.step === 'waiting_for_token_name') {
    const name = ctx.message.text.trim();
    if (!name || name.length > 32) {
      return ctx.reply("❌ Name must be between 1-32 characters. Try again:");
    }
    ctx.session.tokenName = name;
    ctx.session.step = 'waiting_for_token_decimals';
    return ctx.reply(
      `✅ Name set to *${name}*\n\nStep 2/3 — How many *decimals*? \n\n_0 = whole tokens only (like NFTs)\n6 = divisible like USDC\n9 = divisible like SOL_`,
      { parse_mode: "Markdown" }
    );
  }

  if (session?.step === 'waiting_for_token_decimals') {
    const decimals = parseInt(ctx.message.text.trim());
    if (isNaN(decimals) || decimals < 0 || decimals > 9) {
      return ctx.reply("❌ Decimals must be a number between 0 and 9. Try again:");
    }
    ctx.session.tokenDecimals = decimals;
    ctx.session.step = 'waiting_for_token_supply';
    return ctx.reply(
      `✅ Decimals set to *${decimals}*\n\nStep 3/3 — What's the *initial supply*? (e.g. 1000000)`,
      { parse_mode: "Markdown" }
    );
  }

  if (session?.step === 'waiting_for_token_supply') {
    const supply = parseInt(ctx.message.text.trim().replace(/,/g, '')); // handle commas like 1,000,000
    if (isNaN(supply) || supply <= 0) {
      return ctx.reply("❌ Please enter a valid supply (e.g. 1000000):");
    }

    ctx.session.tokenSupply = supply;
    ctx.session.step = 'idle';

    // Show summary and confirm
    await ctx.reply(
      `📋 *Token Summary*\n\n` +
      `• Name: *${ctx.session.tokenName}*\n` +
      `• Decimals: *${ctx.session.tokenDecimals}*\n` +
      `• Supply: *${supply.toLocaleString()}*\n\n` +
      `Creating your token now... ⏳`,
      { parse_mode: "Markdown" }
    );

    // Fire the mint
    const status = await ctx.reply("⛏️ Sending transaction...");
    try {
      const user = await prisma.user.findUnique({
        where: { chatId: ctx.chat.id.toString() }
      });
      if (!user) return ctx.reply("Please run /start first.");

      const { signature, mintAddress, ataAddress } = await mintTokenForUser(
        user.privateKey,
        user.publicKey,
        {
          decimals: ctx.session.tokenDecimals!,
          supply: ctx.session.tokenSupply!,
        }
      );

      await ctx.telegram.editMessageText(
        ctx.chat.id,
        status.message_id,
        undefined,
        `✅ *Token Created!*\n\n` +
        `🏷️ *Name:* ${ctx.session.tokenName}\n` +
        `🔢 *Decimals:* ${ctx.session.tokenDecimals}\n` +
        `💰 *Supply:* ${supply.toLocaleString()}\n\n` +
        `🏦 *Mint Address:*\n\`${mintAddress}\`\n\n` +
        `👛 *Your ATA:*\n\`${ataAddress}\`\n\n` +
        `[View on Explorer](https://explorer.solana.com/tx/${mintAddress}?cluster=devnet)`,
        {
          parse_mode: "Markdown",
          link_preview_options: { is_disabled: true }
        }
      );
    } catch (e: any) {
      await ctx.telegram.editMessageText(
        ctx.chat.id,
        status.message_id,
        undefined,
        `❌ Failed to create token: ${e.message}`
      );
    }
  }
});


async function handleTransaction(ctx: any, recipientAddr: string, amountNum: number) {
  const status = await ctx.reply(`⏳ Sending ${amountNum} SOL to ${recipientAddr.slice(0,6)}...`);

  try {
    const user = await prisma.user.findUnique({ where: { chatId: ctx.chat.id.toString() } });
    if (!user) return ctx.reply("User not found.");

    // Signer & Transaction Logic (Copy-Paste your existing logic here)
    const base64Codec = getBase64Codec();
    const privateKeyBytes = base64Codec.encode(user.privateKey).slice(0, 32);
    const sender = await createKeyPairSignerFromPrivateKeyBytes(privateKeyBytes);

    const { value: latestBlockhash } = await rpc.getLatestBlockhash().send();
    const transferAmount = lamports(BigInt(Math.floor(amountNum * 1_000_000_000)));

    const transactionMessage = pipe(
      createTransactionMessage({ version: 0 }),
      (tx) => setTransactionMessageFeePayerSigner(sender, tx),
      (tx) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, tx),
      (tx) => appendTransactionMessageInstructions([getTransferSolInstruction({
        source: sender,
        destination: address(recipientAddr),
        amount: transferAmount,
      })], tx)
    );

    const signedTx = await signTransactionMessageWithSigners(transactionMessage);
    await sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions })(
      signedTx as any,
      { commitment: "confirmed" }
    );

    const signature = getSignatureFromTransaction(signedTx);
await ctx.telegram.editMessageText(
  ctx.chat.id, 
  status.message_id, 
  undefined, 
  `✅ *Success!* \nSent ${amountNum} SOL.\n[View Transaction](https://explorer.solana.com/tx/${signature}?cluster=devnet)`, 
  { 
    parse_mode: "Markdown",
    // This is a key inside the object, followed by a colon and another object
    link_preview_options: {
      is_disabled: true
    }
  }
);

  } catch (e: any) {
    await ctx.telegram.editMessageText(ctx.chat.id, status.message_id, undefined, `❌ Error: ${e.message}`);
  }
}


bot.action("create_token", async (ctx: any) => {
  await ctx.answerCbQuery();
  ctx.session = { step: 'waiting_for_token_name' };
  await ctx.reply("🪙 Let's create your token!\n\nStep 1/3 — What's the *name* of your token? (e.g. MyToken)", {
    parse_mode: "Markdown"
  });
});

bot.action("my_tokens", async (ctx: any) => {
  await ctx.answerCbQuery("Fetching your tokens...");
  const user = await prisma.user.findUnique({ where: { chatId: ctx.chat.id.toString() } });
  if (!user) return;

  try {
    const tokenAccounts = await rpc.getTokenAccountsByOwner(
      address(user.publicKey),
      { programId: TOKEN_PROGRAM_ADDRESS },
      { encoding: "jsonParsed" }
    ).send();

    if (tokenAccounts.value.length === 0) {
      return ctx.reply("You don't own any tokens yet. Launch one from the Token Center! 🪙");
    }

    const lines = tokenAccounts.value.map((account: any, i: number) => {
      const info = account.account.data.parsed.info;
      const mint = info.mint;
      const balance = info.tokenAmount.uiAmount;
      const shortMint = `${mint.slice(0, 4)}...${mint.slice(-4)}`;
      return `${i + 1}. 🪙 [${shortMint}](https://explorer.solana.com/address/${mint}?cluster=devnet) — *${balance}* tokens`;
    }).join("\n");

    // Build a "Manage" button per token
    const buttons = tokenAccounts.value.map((account: any, i: number) => {
      const mint = account.account.data.parsed.info.mint;
      return [Markup.button.callback(`⚙️ Manage Token ${i + 1}`, `manage_token:${mint}`)];
    });

    await ctx.reply(`📊 *Your Tokens:*\n\n${lines}`, {
      parse_mode: "Markdown",
      link_preview_options: { is_disabled: true },
      ...Markup.inlineKeyboard(buttons)
    });

  } catch (e: any) {
    ctx.reply(`❌ Failed to fetch tokens: ${e.message}`);
  }
});

bot.action(/^manage_token:(.+)$/, async (ctx: any) => {
  await ctx.answerCbQuery();
  const mintAddr = ctx.match[1];
  const shortMint = `${mintAddr.slice(0, 4)}...${mintAddr.slice(-4)}`;

  await ctx.reply(
    `⚙️ *Managing Token*\n\`${mintAddr}\`\n\nWhat do you want to do?`,
    {
      parse_mode: "Markdown",
      ...Markup.inlineKeyboard([
        [Markup.button.callback("🚫 Revoke Mint Authority", `revoke_mint:${mintAddr}`)],
        [Markup.button.callback("❄️ Revoke Freeze Authority", `revoke_freeze:${mintAddr}`)],
        [Markup.button.callback("🚫❄️ Revoke Both", `revoke_both:${mintAddr}`)],
        [Markup.button.callback("⬅️ Back", "my_tokens")],
      ])
    }
  );
});


async function getSigner(privateKeyRaw: string) {
  const base64Codec = getBase64Codec();
  const privateKeyBytes = base64Codec.encode(privateKeyRaw).slice(0, 32);
  return createKeyPairSignerFromPrivateKeyBytes(privateKeyBytes);
}


async function revokeAuthority(
  privateKeyRaw: string,
  mintAddr: string,
  authorityType: AuthorityType
) {
  const payer = await getSigner(privateKeyRaw);
  const { value: latestBlockhash } = await rpc.getLatestBlockhash().send();

  const revokeIx = getSetAuthorityInstruction({
    owned: address(mintAddr),
    owner: payer,
    authorityType,
    newAuthority: null,  // null = permanently revoke
  });

  const transactionMessage = pipe(
    createTransactionMessage({ version: 0 }),
    (tx) => setTransactionMessageFeePayerSigner(payer, tx),
    (tx) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, tx),
    (tx) => appendTransactionMessageInstructions([revokeIx], tx)
  );

  const signedTx = await signTransactionMessageWithSigners(transactionMessage);
  await sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions })(
    signedTx as any,
    { commitment: "confirmed" }
  );

  return getSignatureFromTransaction(signedTx);
}


bot.action(/^revoke_mint:(.+)$/, async (ctx: any) => {
  await ctx.answerCbQuery();
  const mintAddr = ctx.match[1];
  const status = await ctx.reply("⏳ Revoking mint authority...");

  try {
    const user = await prisma.user.findUnique({ where: { chatId: ctx.chat.id.toString() } });
    if (!user) return;

    const signature = await revokeAuthority(user.privateKey, mintAddr, AuthorityType.MintTokens);

    await ctx.telegram.editMessageText(
      ctx.chat.id, status.message_id, undefined,
      `✅ *Mint Authority Revoked!*\n\nNo one can ever mint more of this token.\n\n[View Transaction](https://explorer.solana.com/tx/${signature}?cluster=devnet)`,
      { parse_mode: "Markdown", link_preview_options: { is_disabled: true } }
    );
  } catch (e: any) {
    await ctx.telegram.editMessageText(
      ctx.chat.id, status.message_id, undefined,
      `❌ Failed: ${e.message}`
    );
  }
});

bot.action(/^revoke_freeze:(.+)$/, async (ctx: any) => {
  await ctx.answerCbQuery();
  const mintAddr = ctx.match[1];
  const status = await ctx.reply("⏳ Revoking freeze authority...");

  try {
    const user = await prisma.user.findUnique({ where: { chatId: ctx.chat.id.toString() } });
    if (!user) return;

    const signature = await revokeAuthority(user.privateKey, mintAddr, AuthorityType.FreezeAccount);

    await ctx.telegram.editMessageText(
      ctx.chat.id, status.message_id, undefined,
      `✅ *Freeze Authority Revoked!*\n\nNo one can ever freeze holders of this token.\n\n[View Transaction](https://explorer.solana.com/tx/${signature}?cluster=devnet)`,
      { parse_mode: "Markdown", link_preview_options: { is_disabled: true } }
    );
  } catch (e: any) {
    await ctx.telegram.editMessageText(
      ctx.chat.id, status.message_id, undefined,
      `❌ Failed: ${e.message}`
    );
  }
});

bot.action(/^revoke_both:(.+)$/, async (ctx: any) => {
  await ctx.answerCbQuery();
  const mintAddr = ctx.match[1];
  const status = await ctx.reply("⏳ Revoking both authorities...");

  try {
    const user = await prisma.user.findUnique({ where: { chatId: ctx.chat.id.toString() } });
    if (!user) return;

    // Run both revocations sequentially (two separate transactions)
    await revokeAuthority(user.privateKey, mintAddr, AuthorityType.MintTokens);
    const signature = await revokeAuthority(user.privateKey, mintAddr, AuthorityType.FreezeAccount);

    await ctx.telegram.editMessageText(
      ctx.chat.id, status.message_id, undefined,
      `✅ *Both Authorities Revoked!*\n\nThis token now has a fixed supply and no one can freeze holders. This is permanent.\n\n[View Transaction](https://explorer.solana.com/tx/${signature}?cluster=devnet)`,
      { parse_mode: "Markdown", link_preview_options: { is_disabled: true } }
    );
  } catch (e: any) {
    await ctx.telegram.editMessageText(
      ctx.chat.id, status.message_id, undefined,
      `❌ Failed: ${e.message}`
    );
  }
});
//web-hook servers

const secretPath = `/telegraf/${bot.secretPathComponent()}`;
app.use(bot.webhookCallback(secretPath));

app.listen(PORT, async () => {
  console.log(`Server listening on port ${PORT}`);
  try {
    await bot.telegram.setWebhook(`${WEB_DOMAIN}${secretPath}`);
    console.log(`Webhook active: ${WEB_DOMAIN}${secretPath}`);
  } catch (e) {
    console.error("Webhook registration failed:", e);
  }
});