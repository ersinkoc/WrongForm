# ADR 0891 — Kuruluş betik taslaklarını yönetim API'sinde düzenle

Durum: Kabul edildi

## Bağlam

Betik editörü bir taslak ve değişmez geçmiş açabilmeli. Kaynak kodu yalnız gerekli yetkili yanıtlarda görünmeli.

## Karar

Kuruluş yönetim oturumu taslağı birinci sürümle oluşturur. Daha sonraki farklı kaynaklar güncel ETag ile tek işlemde sürüm ekler. Betik ve sürüm listeleri özet döndürür. Tek betik ve tek sürüm yanıtları kaynağı da içerir. Oluşturma tekrarları ve denetim olayları kaynak metnini saklamaz.

## Sonuçlar

Eşzamanlı editörler aynı sürümün üstüne yazamaz. Tarayıcı ve API sözleşmesi, çalıştırma ve yayımlama adımlarından bağımsız ilerler.
