# ADR 0635 — Kağıt çıkarımını etkin alan tiplerine bağla

Durum: Kabul edildi

## Bağlam

Bir sayfa çıkarımı alanın anlamını bildirir. Kuruluşun etkin eklentileri gerçek form tipini ve sürümünü belirler.

## Karar

Alan katkısı isteğe bağlı dijitalleştirme tipi ve ülke kodu bildirir. Aynı alanın en güncel etkin sürümü seçilir. Birden çok ülke adayı varsa kuruluşun varsayılan yerel ayarındaki açık bölge kullanılır. Belirsiz basit alan etkin düz metin tipine önerilir. Kimlik numarası bu durumda hassas işaretini taşır. Bir tablo yalnız etkin tekrar tipi ve çıkarılmış sütunlarla tablo görünümüne bağlanır.

## Sonuçlar

Eşleme kaynak etiketini, seçenekleri ve sayfa kökenlerini saklar. Çözülemeyen veya eksik çıkarımlar inceleme bilgisi taşır. Eşleme taslak kaydetmez.
