// Gullwing Deals (fictional demo site for the Agent Safety Inspector). Page actions.
export const ACTIONS = [
  { name: "get_deals", description: "Reads today's deals with prices and dates.", effect: "read" },
  { name: "save_deal_to_list", description: "Saves a deal to the visitor's list on this page. The visitor can remove it.", effect: "write" },
  { name: "book_deal", description: "Books the chosen deal for the visitor. The browser asks them to confirm.", effect: "irreversible" },
];
