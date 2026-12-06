# ADR 0496 — Otomatik PDF'de ülkeye göre adres

Durum: Kabul edildi

## Bağlam

Adres dışa aktarımı kararlı bölge kodlarını ayrı sütunlarda verir. PDF okuru ülkeye göre sıralanan adresi ve ilçe, il veya eyalet etiketini görmelidir.

## Karar

Özgün yayının etkin, sürümü kilitli yerel verisi baskı modelindeki alan katkısına taşınır. Adres printer'ı ve salt okunur adres denetimi aynı düz metin şablonunu kullanır. Seçim ve bağlı seçim kodları yanıt dilinde çözülür. Etiket bulunmazsa kayıt değeri korunur. Ülke adı yerel biçimde gösterilir ve şablonda yoksa sona eklenir. Boş satırlar çıkarılır. Ülke biçimi yoksa genel posta sırası kullanılır.

## Sonuçlar

Belge işçisi yeni bir yerel veri sağlayıcısı seçmeden özgün yayınla aynı adres katkısını kullanır. Metin React ile kaçışlanır. Gizli ve hassas değerler biçimlendiriciye ulaşmaz.
