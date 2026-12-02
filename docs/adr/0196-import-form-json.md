# 0196 — Form kütüphanesinden JSON şeması içe aktar

Durum: Kabul edildi

## Bağlam

Forms API içe aktarılan şemadan taslak oluşturabiliyor. Form sahibinin aynı işlemi kütüphanedeki Yeni form dialogundan yapabilmesi gerekir.

## Karar

- Yeni form dialogu boş taslak ve WrongForm JSON dosyası seçeneklerini sunar. Dosya tarayıcıda ortak şema ve yapı denetiminden geçer.
- Form adı boşsa dosya adından önerilir. Kullanıcı yetkili hedefi seçer ve mevcut `from.importSchema` kaynağıyla taslağı oluşturur.
- Dosya ve nihai JSON istek gövdesi 1 MiB sınırını izler. Aynı başarılı isteğin tekrarında oluşturma anahtarı korunur.

## Sonuçlar

İçe aktarılan form düzenlenebilir olarak kütüphaneye eklenir. Sunucu aynı şema ve çalışma alanı doğrulamasını uygular.
