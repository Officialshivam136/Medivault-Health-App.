"use client";
import { useSyncExternalStore } from "react";

const key = "medivault.language";
const subscribe = (update: () => void) => {
  window.addEventListener("storage", update);
  window.addEventListener(key, update);
  return () => {
    window.removeEventListener("storage", update);
    window.removeEventListener(key, update);
  };
};
function read() {
  try {
    return localStorage.getItem(key) === "hi";
  } catch {
    return false;
  }
}
export function useLanguage() {
  const hi = useSyncExternalStore(subscribe, read, () => false);
  return {
    hi,
    t: (en: string, hindi: string) => (hi ? hindi : en),
    toggle: () => {
      try {
        localStorage.setItem(key, hi ? "en" : "hi");
        window.dispatchEvent(new Event(key));
      } catch {}
    },
  };
}
export const hindiSections: Record<string, string> = {
  Overview: "मुख्य पृष्ठ",
  Records: "रिकॉर्ड",
  Medications: "दवाइयाँ",
  Appointments: "अपॉइंटमेंट",
  Sharing: "अनुमति",
  Profile: "प्रोफ़ाइल",
  Family: "परिवार",
  Emergency: "आपातकालीन कार्ड",
};
export const hindiDescriptions: Record<string, string> = {
  Overview: "आपकी स्वास्थ्य जानकारी एक जगह।",
  Records: "रिपोर्ट, पर्चे और डॉक्टर से हुई मुलाकातें देखें।",
  Medications: "वर्तमान और पिछली दवाइयाँ व रिमाइंडर।",
  Appointments: "समय बुक करें और फ़ॉलो-अप देखें।",
  Sharing: "तय करें कि कौन आपके रिकॉर्ड देख सकता है।",
  Profile: "व्यक्तिगत जानकारी और एलर्जी अपडेट करें।",
  Family: "आश्रितों की जानकारी और परिवार की अनुमति सँभालें।",
  Emergency: "तय करें कि QR स्कैन करने पर क्या दिखे।",
};
