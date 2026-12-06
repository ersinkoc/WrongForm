# ADR 0517 — Tasarlanmış baskının izinli alan kapsamı

Durum: Kabul edildi

## Bağlam

Tasarlanmış PDF gövdesi ve eklenti öğeleri form yanıtının WFX kapsamına ihtiyaç duyar. Bu kapsam yalnız basılabilir alanlardan kurulmalıdır.

## Karar

Sunucu, otomatik PDF'nin kapsam ağacından bir WFX kaydı ve bir biçimlendirilmiş alan dizini çıkarır. Bir alan biçimleyicisi baskıyı açıkça bastırıyorsa değer iki dizinden de çıkarılır. İç repeat bağlamı yalnız kendi kayıt ve dosyalarını çözer; kök kapsamı ayrı kalır. Basılabilir alan etiketleri, yayın özellikleri, çözülmüş seçenekler ve mevcut otomatik PDF biçimleme yolu yeniden kullanılır.

## Sonuçlar

Yanıtın ham değerleri tasarlanan belgeye geçmez. Gizli, pasif ve hassas alanlar WFX, alan blokları ve PDF öğeleri için aynı kapsam denetimini paylaşır.
