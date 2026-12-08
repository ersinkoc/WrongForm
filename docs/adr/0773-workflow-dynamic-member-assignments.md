# ADR 0773 — İfade ve veri kümesiyle üye ataması

Durum: Kabul edildi

## Bağlam

Bir form, departmanına veya yanıtına göre başka bir kuruluş üyesine yönlenebilir.

## Karar

- Yayımlanmış üye görevi ifade sonucundan veya etkin veri kümesi satırından üye kimliği ya da e-posta çözer.
- Atama ve eskalasyon mevcut çalışma alanı okuyucu denetimini uygular. Sonuçta yalnız etkin üye kimliği veya uygun paylaşılan rol saklanır.
- Geçersiz ya da üye dışı ilk atama, mevcut `workflow.no_assignees` işleyişini kullanır.

## Sonuçlar

Dış katılımcı onayı bağımsız aksiyon bağlantısı özelliğine bağlıdır.
