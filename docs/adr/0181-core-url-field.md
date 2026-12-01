# 0181 — Web adresi alanı

Durum: Kabul edildi

## Bağlam

Formlar bir internet adresi saklamalı ve izin verilen protokolleri form bazında belirleyebilmelidir.

## Karar

- `core-fields/url` mutlak HTTP veya HTTPS adresini kırpılmış metin olarak saklar. Varsayılan olarak iki protokol de açıktır. `protocols` en az bir benzersiz protokol ister.
- Sunucu ve tarayıcı aynı vld değer şemasını kullanır. Önizleme `type=url` ve URL klavyesi kullanır. Adres ağ üzerinden sorgulanmaz.
- Ayarlar, metin enum dizilerindeki seçenekleri Radix onay kutuları olarak gösterir. Seçimler mevcut toplu alan seçenekleri işlemiyle kaydolur.

## Sonuçlar

Form sahibi yalnız HTTPS seçebilir. Geçersiz adres ve protokol seçimi kayda geçmez.
