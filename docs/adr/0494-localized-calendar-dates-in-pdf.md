# ADR 0494 — Otomatik PDF'de yerelleştirilmiş takvim tarihleri

Durum: Kabul edildi

## Bağlam

Takvim denetimi yanıtı yerel dilde gösteriyor. Otomatik PDF, aynı `date` ve `daterange` alanlarını ISO dışa aktarım hücreleri üzerinden basıyor.

## Karar

Sunucu `fieldPrint` katkısı etiketli tabloya ek olarak düz metin döndürebilir. `undefined` mevcut dışa aktarım yoluna devam eder. `null` alanı gizler. Renderer metni kaçışlar ve boş alan ayarını uygular.

`date` ve `daterange`, doldurma denetimiyle ortak orta uzunlukta Gregoryen tarih biçimlendiricisini kullanır. Kairos takvim gününü UTC'de çözer. Biçimlendirici UTC ve yanıt dilini kullanır, desteklenmeyen diller için İngilizceye döner. Aralık iki uçla `Intl.DateTimeFormat.formatRange` üzerinden biçimlenir. Boş veya biçimlendirilemeyen eski değer dışa aktarım yoluna döner.

## Sonuçlar

Takvim günü, sunucu saat diliminden bağımsızdır. Saklanan değer ve dışa aktarım hücreleri ISO olarak kalır. Tarih ve saat damgasının bölge seçimi ayrı görevde ele alınır.
