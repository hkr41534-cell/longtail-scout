// Solana JSON-RPC client. Used for the onchain facts a price feed cannot give you:
// mint authority, freeze authority, supply, and holder concentration.

const ENDPOINTS = [
  process.env.SOLANA_RPC,
  "https://api.mainnet-beta.solana.com",
  "https://solana-rpc.publicnode.com",
].filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function rpcOnce(endpoint, method, params) {
  const t0 = Date.now();
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await res.json();
  if (body.error) {
    const err = new Error(`Solana RPC ${method}: ${body.error.message}`);
    err.rpcError = body.error;
    throw err;
  }
  return {
    data: body.result,
    src: {
      label: `Solana RPC ${method}`,
      url: endpoint,
      payload: JSON.stringify(params).slice(0, 200),
      fetchedAt: new Date().toISOString(),
      ms: Date.now() - t0,
    },
  };
}

/** Tries every endpoint in turn, then one delayed retry on the first. */
async function rpc(method, params) {
  let lastErr;
  for (const endpoint of ENDPOINTS) {
    try {
      return await rpcOnce(endpoint, method, params);
    } catch (e) {
      lastErr = e;
    }
  }
  await sleep(1200);
  for (const endpoint of ENDPOINTS) {
    try {
      return await rpcOnce(endpoint, method, params);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

/** Mint account: decimals, supply, mintAuthority, freezeAuthority. */
export async function mintInfo(mint) {
  const { data, src } = await rpc("getAccountInfo", [mint, { encoding: "jsonParsed" }]);
  const info = data?.value?.data?.parsed?.info;
  if (!info) return null;
  return {
    data: {
      decimals: info.decimals,
      supplyRaw: info.supply,
      supply: Number(info.supply) / 10 ** Number(info.decimals),
      mintAuthority: info.mintAuthority, // null = renounced
      freezeAuthority: info.freezeAuthority, // null = cannot freeze holders
      isInitialized: info.isInitialized,
    },
    src,
  };
}

/** Largest token accounts. Used to measure holder concentration. */
export async function largestAccounts(mint) {
  const { data, src } = await rpc("getTokenLargestAccounts", [mint]);
  const rows = (data?.value || []).map((r) => ({
    address: r.address,
    amountRaw: r.amount,
    amount: Number(r.amount) / 1e0, // raw; caller normalises with decimals
    uiAmount: r.uiAmount,
  }));
  return { data: rows, src };
}

/** Current slot + block height, proves the RPC is live at memo time. */
export async function chainHead() {
  const { data, src } = await rpc("getSlot", []);
  return { data, src };
}

/** Resolve the owner of a token account (so we can flag known pool/LP accounts). */
export async function accountOwners(addresses) {
  const { data, src } = await rpc("getMultipleAccounts", [
    addresses,
    { encoding: "jsonParsed" },
  ]);
  const owners = (data?.value || []).map((v) => v?.data?.parsed?.info?.owner ?? null);
  return { data: owners, src };
}
