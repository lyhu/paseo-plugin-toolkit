export const sidebarMenuIconSize = 15;

export const sidebarMenuStyles = {
  panel: {
    padding: 6,
    borderRadius: 10,
    borderWidth: 1,
    elevation: 8,
    boxShadow: "0 6px 24px rgba(0,0,0,0.22)",
  },
  list: { gap: 1 },
  heading: {
    fontSize: 12,
    paddingHorizontal: 8,
    paddingTop: 4,
    paddingBottom: 5,
  },
  headingSeparator: { height: 1, marginBottom: 4 },
  separator: { height: 1, marginVertical: 4 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 32,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  label: { fontSize: 13 },
} as const;
