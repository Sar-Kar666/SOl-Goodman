import express from "express";
import { Telegraf, Markup } from "telegraf";
import * as dotenv from "dotenv";
import { prisma } from "./lib/prisma";
import { generateNewWallet } from "./keygen"; 

dotenv.config();

const { BOT_TOKEN, WEB_DOMAIN, PORT = 3000 } = process.env;

if (!BOT_TOKEN || !WEB_DOMAIN) {
  throw new Error("Missing BOT_TOKEN or WEB_DOMAIN in .env");
}

const bot = new Telegraf(BOT_TOKEN);
const app = express();

/**
 * 1. THE HELPER FUNCTION (The "Builder")
 * This is what was causing the error. We define it as 'getWalletUI' here.
 */
const getWalletUI = (user: any) => {
  const balanceSol = 0.0000;

  const text = `
🚀 *Current Wallet*

*Address:* \`${user.publicKey}\`
*Balance:* \`${balanceSol.toFixed(4)} SOL\`

Tap to copy address and send SOL to deposit.

*Network:* Solana Devnet (Simulated)
  `.trim();

  const keyboard = Markup.inlineKeyboard([
    [
      Markup.button.url("View on Solexplorer↗️", `https://explorer.solana.com/address/${user.publicKey}?cluster=devnet`),
      Markup.button.callback("Close ❌", "close_menu")
    ],
    [
      Markup.button.callback("Deposit SOL 💰", "deposit_sol"),
      Markup.button.callback("Buy SOL 💳", "buy_sol")
    ],
    [
      Markup.button.callback("Withdraw all SOL", "withdraw_all"),
      Markup.button.callback("Withdraw X SOL", "withdraw_x")
    ],
    [
      Markup.button.callback("Manage Wallets", "manage_wallets"),
      Markup.button.callback("Manage Tokens", "manage_tokens")
    ],
    [
      Markup.button.callback("Reset All Wallets", "reset_all"),
      Markup.button.callback("Export Seed Phrase", "export_seed")
    ],
    [Markup.button.callback("Refresh 🔄", "refresh_wallet")]
  ]);

  return { text, keyboard };
};

// --- Bot Logic ---

bot.start(async (ctx) => {
  const chatId = ctx.chat.id.toString();

  try {
    let user = await prisma.user.findUnique({ where: { chatId } });

    if (!user) {
      const { mnemonic, privateKey, publicKey } = generateNewWallet(); 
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

    /**
     * 2. THE CALL (The "Unboxing")
     * We call 'getWalletUI' which now matches the function name above.
     */
    const { text, keyboard } = getWalletUI(user);
    return await ctx.replyWithMarkdown(text, keyboard);
  } catch (e) {
    console.error("Database Error:", e);
    ctx.reply("System error: Could not initialize your wallet.");
  }
});

bot.command("wallet", async (ctx) => {
  const user = await prisma.user.findUnique({ where: { chatId: ctx.chat.id.toString() } });
  if (!user) return ctx.reply("Please run /start first.");

  const { text, keyboard } = getWalletUI(user);
  return await ctx.replyWithMarkdown(text, keyboard);
});

// --- Actions ---
bot.action("close_menu", (ctx) => ctx.deleteMessage());

bot.action("refresh_wallet", async (ctx) => {
  const user = await prisma.user.findUnique({ where: { chatId: ctx.chat?.id.toString() } });
  if (!user) return ctx.answerCbQuery("User not found.");

  const { text, keyboard } = getWalletUI(user);
  try {
    await ctx.editMessageText(text, { parse_mode: "Markdown", ...keyboard });
    await ctx.answerCbQuery("Refreshed!");
  } catch (e) {
    await ctx.answerCbQuery("No changes.");
  }
});

// --- Webhook Setup ---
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