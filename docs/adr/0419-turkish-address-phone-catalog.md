# ADR 0419 — Türkiye il, ilçe ve telefon verileri

Durum: Kabul edildi

## Bağlam

Adres formu il ve ilçeyi çevrimdışı seçebilmeli. Seçenek kimlikleri verinin sıraya dizilmesi veya etiket düzeltmesiyle değişmemeli.

## Karar

İl kodu iki basamaklı YSK il kodudur. İlçe kodu bu kod ve ilk paketlemede sabitlenen ASCII ilçe anahtarından oluşur. Paket JSON'u yalnız il/ilçe adlarını ve kodlarını saklar. 2023 ve 2024 YSK tabloları 81 il ve 51 merkez dahil 973 seçim çevresinde eşleştirildi. Samsun’daki tarih biçimine dönüşmüş ilçe adı valilikten doğrulandı. [YSK 2023](https://www.ysk.gov.tr/doc/dosyalar/docs/14Mayis2023/IL_ILCE_SECMEN_SANDIK_SAYILARI.pdf), [YSK 2024](https://www.ysk.gov.tr/doc/dosyalar/docs/2024MahalliIdareler/2024KesinAdayListeleri/ilce%20belediye%20meclisi_aday%20say%C4%B1lar%C4%B1.pdf), [Samsun Valiliği](https://www.samsun.gov.tr/19mayis).

`locale-tr/provinces` tüm illeri, `locale-tr/districts` yalnız `province` koduna ait ilçeleri döndürür. TR adresi beş haneli posta kodu, mahalle/köy, cadde ve bina bilgisi ile il ve ilçeyi kullanır. `+90` planı 10 haneli coğrafi, mobil ve coğrafi olmayan numaraları, ulusal `0` ön ekini tanır. [PTT adres standardı](https://postakodu.ptt.gov.tr/dosyalar/adres.pdf#page=3), [BTK ulusal planı](https://btk.gov.tr/ulusal-numaralandirma-plani), [BTK Türkiye numara uzunluğu bildirimi](https://www.itu.int/dms_pub/itu-t/oth/02/02/T02020000D60002PDFE.pdf#page=1).

## Sonuçlar

İlçe etiketi değiştiğinde kayıtlı anahtar korunur. Kaynakların yayımlanmış adres denetimine bağlanması P3-T18d'de tamamlanır.
