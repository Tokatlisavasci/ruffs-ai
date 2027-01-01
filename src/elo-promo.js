// Elo (elo.ad) reklam köprüsü. esbuild ile public/promo.js olarak paketlenir.
import { EloSDK, mountEloAd } from '@elo-ads/web-sdk/core';

const PUBLISHER_ID = '6b30ddab796bd4dc1a33c9ac';
const AD_UNIT_ID = '6b37db89f69731418af1a700';

let sdkPromise = null;
let current = null; // { el, unmount }

function getSdk() {
  if (!sdkPromise) {
    sdkPromise = (async () => {
      const sdk = new EloSDK({ publisherId: PUBLISHER_ID, adUnitId: AD_UNIT_ID });
      await sdk.init();
      return sdk;
    })().catch((err) => {
      sdkPromise = null;
      throw err;
    });
  }
  return sdkPromise;
}

function clear() {
  if (!current) return;
  try {
    current.unmount();
  } catch {}
  current = null;
}

// container: reklamın çizileceği boş kapsayıcı. Reklam yoksa false döner.
async function show(container, params = {}) {
  clear();
  try {
    const sdk = await getSdk();
    const res = await sdk.fetchAds(params);
    if (!res || !res.ad || !container.isConnected) return false;
    const unmount = mountEloAd(container, sdk, res.ad, { sponsoredLabel: 'Sponsorlu' });
    current = { unmount };
    return true;
  } catch {
    return false;
  }
}

window.RuffsPromo = { show, clear };
