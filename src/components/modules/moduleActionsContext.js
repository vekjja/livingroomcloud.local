import { createContext } from "react";

// A dashboard card's close and maximize buttons sit at the right end of its
// title row. The card provides a ref callback here, the title row hands it
// the element that holds the buttons, and the card draws them into it.
// Null outside a card.
export const ModuleActionsSlot = createContext(null);
