# ADR 0424 — Uluslararası telefon kataloğunun kaynağı

Durum: Kabul edildi

## Bağlam

Varsayılan katalogda NANP dışında da güncel ülke çağrı kodu, ulusal biçim ve örnekler gerekiyor. ITU'nun birleşik arama prosedürleri tablosu 2011 tarihli. Güncellemeler ülke bildirimlerinde ayrı ayrı yayımlanıyor. [ITU kod ve plan kayıtları](https://www.itu.int/oth/t0202/en), [ITU birleşik tablo](https://www.itu.int/dms_pub/itu-t/opb/sp/t-sp-e.164c-2011-pdf-e.pdf).

## Karar

Google libphonenumber v9.0.44 sürümünden coğrafi numara metadatası, çalışma zamanında ağ kullanmayan paket tablosuna dönüştürülür. Ülke kodu, çağrı kodu, genel ulusal desen, sayısal trunk öneki ve yayımlanmış örnek alınır. Mevcut +1 bölgeleri ve Türkiye varsayılanı korunur. Kaynak sürümü, Apache-2.0 lisans metni ve atıf paketle taşınır. WrongForm MIT lisansını korur. Kayıtlar güvenli eşleyicinin desteklediği biçime dönüştürülür. Ulusal biçim sınırları örneklerle ve ITU’nun güncel çağrı kodlarıyla sınanır. [libphonenumber veri kaynağı](https://github.com/google/libphonenumber/blob/v9.0.44/resources/PhoneNumberMetadata.xml), [Apache-2.0 lisansı](https://github.com/google/libphonenumber/blob/v9.0.44/LICENSE).

## Sonuçlar

Üçüncü taraf telefon verisini paketleme kararı 3 Aralık 2026'da onaylandı. Yerel eklentiler kendi ülke biçimlerini geçersiz kılabilir.
