import { useMediaQuery } from "@mui/material";

// A phone is narrow, or held on its side, which makes it wide and low. A
// computer's window that is made low has a mouse, and stays a computer.
export const PHONE = "(max-width: 599.95px), (pointer: coarse) and (max-height: 599.95px)";

/** usePhone says whether the dashboard is laid out for a phone. */
export const usePhone = () => useMediaQuery(PHONE, { noSsr: true });
