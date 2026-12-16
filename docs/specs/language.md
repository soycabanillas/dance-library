# Spec — Language (LNG)

### LNG-1 — English and Spanish

- Settings has Language: Automatic (follows the Mac's language), English, Español. The header has a quick EN/ES switch.
- Automatic uses the first preferred language of the Mac: Spanish if it starts with `es`, otherwise English.
- Every interface string is translated; both dictionaries have exactly the same keys (tested). User text (titles,
  notes, category names) is not translated.
- The choice is saved on the server and survives reloads.
