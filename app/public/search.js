// Use the same spelling for matching on desktop, TV and phone. Keep display names intact.
export const searchKey = text => text.normalize('NFKD').replace(/\p{M}/gu,'').toLocaleLowerCase();
