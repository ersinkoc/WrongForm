# ADR 0549 — Özel PDF kaynak çalışma alanını form tasarımcısında aç

Durum: Kabul edildi

## Bağlam

Bir formun mevcut PDF şablonuna, formun belge tasarımcısından gidilebilmeli.

## Karar

Mevcut PDF görünümü aynı formun kaynak listesini, PDF yüklemesini, sayfa seçimini ve AcroForm bilgilerini açar. Tarayıcı, yetkili uçtan gelen PNG'yi ortak canvas önizlemesiyle gösterir. Kaynağın tarama durumu görünür, temiz olmayan dosyadan görsel alınmaz. Yayımlanmamış blok düzenlemesiyle görünüm değiştirme onay gerektirir.

## Sonuçlar

Form tasarımcısı ve kaynak görünümü doğrudan adresle açılır. Başarısız bir PDF yüklemesi aynı dosya seçimi ve tekrar anahtarıyla yeniden denenebilir.
