# ADR 0424 — Uluslararası telefon kataloğunun kaynağı

Durum: Önerildi

## Bağlam

Varsayılan katalogda NANP dışında da güncel ülke çağrı kodu, ulusal biçim ve örnekler gerekiyor. ITU'nun birleşik arama prosedürleri tablosu 2011 tarihli. Güncellemeler ülke bildirimlerinde ayrı ayrı yayımlanıyor. [ITU kod ve plan kayıtları](https://www.itu.int/oth/t0202/en), [ITU birleşik tablo](https://www.itu.int/dms_pub/itu-t/opb/sp/t-sp-e.164c-2011-pdf-e.pdf).

## Karar

Google libphonenumber'ın sabitlenmiş bir sürümünden yalnız coğrafi numara metadatası çalışma zamanında ağ kullanmayan küçük bir paket tablosuna dönüştürülür. Kaynak sürümü, Apache-2.0 lisans metni ve atıf paketle taşınır. WrongForm MIT lisansını korur. Kayıtlar güvenli eşleyicinin desteklediği biçime dönüştürülür. Ulusal biçim sınırları örneklerle ve ITU’nun güncel çağrı kodlarıyla sınanır. [libphonenumber veri kaynağı](https://github.com/google/libphonenumber/blob/master/resources/PhoneNumberMetadata.xml), [Apache-2.0 lisansı](https://github.com/google/libphonenumber/blob/master/LICENSE).

## Sonuçlar

Üçüncü taraf metadatasını paketleme kararı `AGENTS.md` §6 uyarınca insan onayı gerektirir. Yerel eklentiler kendi ülke biçimlerini geçersiz kılabilir.
