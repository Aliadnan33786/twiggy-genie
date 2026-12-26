export const moodThemes = {
  sweet:{label:'Sweet cravings',names:/\b(?:rasmalai|custard|chikki|gulab jamun|brownie)\b/i,description:'desserts and sweets by menu name'},
  movie:{label:'Movie snacks',names:/\b(?:samosa|pakor[ae]|chaat|vada|pav|momos?|roll|wrap|sandwich|noodles|dosa|idli|tikka)\b/i,description:'snack-style names in the menu'},
  comfort:{label:'Comfort food',names:/\b(?:khichdi|dal|rice|soup|idli|sambar|upma|dosa|porridge)\b/i,description:'familiar menu choices such as khichdi, dal, rice or idli'},
  date:{label:'Date night',names:/\b(?:paneer|tikka|biryani|thali|curry|salad|dosa|noodles|bowl|khichdi|manchurian|chole bhature|fried rice)\b/i,description:'dinner-style names in the menu'},
  party:{label:'Food for friends',names:/\b(?:biryani|dosa|idli|chaat|noodles|momos?|roll|wrap|tikka|pizza|sandwich|thali|pav|samosa)\b/i,description:'meal and snack names that are available in multiple portions'},
};
