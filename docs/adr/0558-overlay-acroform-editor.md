# ADR 0558 — Doldurulabilir PDF alanlarının açık eşlemesi

Durum: Kabul edildi

## Bağlam

Bir kaynak PDF'den gelen alan önerisi, form yanıtının belgeye aktarılacağına tek başına karar veremez.

## Karar

AcroForm denetçisi, özel kaynak incelemesindeki alanları gösterir. Yazılabilir alanlarda kullanıcı form alanı seçer, uygun WFX girer veya öneriyi doğrudan uygular. Seçim ve metin alanları metin bağı, onay kutuları koşullu işaret bağı kullanır. Eşlemeler kaynak kimliğine göre tutulur.

## Sonuçlar

Öneriler açık onaydan sonra taslağa geçer. Salt okunur alanlar görünür. Kaynak değişikliği diğer kaynağın eşlemesini etkilemez.
