# Spec — Language (LNG)

<!-- criteria -->

### LNG-1 — English and Spanish

- `LNG-1.1` Settings has Language: Automatic (follows the Mac's language), English, Español.
- `LNG-1.2` The header has a quick EN/ES switch.
- `LNG-1.3` Automatic uses the first preferred language of the Mac: Spanish if it starts with `es`, otherwise English.
- `LNG-1.4` Every interface string is translated;
- `LNG-1.5` both dictionaries have exactly the same keys (tested).
- `LNG-1.6` User text (titles, notes, category names) is not translated.
- `LNG-1.7` The choice is saved on the server and survives reloads.
