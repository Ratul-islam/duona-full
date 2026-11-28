import * as WebBrowser from "expo-web-browser";

import { ENV } from "../../config/env";
import { showAlert } from "../app/appAlert";

async function open(url: string | undefined, label: string) {
  if (!url) {
    showAlert(label, `The ${label} isn't available yet.`);
    return;
  }
  try {
    await WebBrowser.openBrowserAsync(url);
  } catch {
    showAlert(label, `Couldn't open the ${label}. Please try again.`);
  }
}

/** The Privacy Policy and Terms & Conditions, on one page. */
export const openLegal = () => open(ENV.LEGAL_URL, "Privacy & Terms");
