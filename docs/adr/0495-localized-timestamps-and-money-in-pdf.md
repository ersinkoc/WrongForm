# ADR 0495 — Otomatik PDF'de saatli tarih ve para

Durum: Kabul edildi

## Bağlam

Saatli tarih ve para alanları saklama ve dışa aktarım için kararlı biçimler taşır. PDF okuru yerel tarih ve tutar ile birlikte saat dilimi ve para birimini de görmelidir.

## Karar

Saatli tarih alanı, kaydedilen anı özgün yayındaki sabit IANA diliminde, Gregoryen takvim ve yanıt diliyle biçimler. Saniye ve UTC farkı basılır. `respondent` ayarında kayıt yalnız UTC anını taşıdığı için PDF UTC kullanır ve bunu etiketler. Sunucu ortamının yerel saati belgeye etki etmez.

Para alanı, yayın özellikleriyle doğrulanan tutarı form denetimindeki kesin alt birim biçimlendiricisi ile yerelleştirir. Kaydedilen kod tutarın yanında yer alır. Desteklenmeyen yanıt dili İngilizceye döner. Boş veya biçimlendirilemeyen eski değer, mevcut baskı yolunu kullanır.

## Sonuçlar

Geri alınan saatlerde iki farklı an ayırt edilir. PDF görünümü UTC zaman damgası ve kesin ondalık dışa aktarım hücrelerinden bağımsızdır.
