# ADR 0924 — Kuruluşun asgari yanıt saklama süresi

Durum: Kabul edildi

## Bağlam

Yayımlanmış formlar kendi otomatik anonimleştirme ve silme sürelerini belirler. Kuruluşun ortak asgari süresini yönetmesi gerekir.

## Karar

Kuruluş yöneticisi isteğe bağlı bir asgari gün sayısı belirler. Otomatik iş, henüz işlem görmemiş yanıtlar için yayımdaki süreyle kuruluş süresinin büyük olanını kullanır. Yönetici asgari süreyi azaltır veya kapatırsa otomatik iş yeniden yayımdaki sürenin izin verdiği tarihe kadar bekler. Kurulumun isteğe bağlı üst sınırı yeni kural ve ayarların kaydında doğrulanır. Mevcut kuralların otomatik tarihini kısaltmaz.

## Sonuçlar

Etkin saklama kilitleri, doğrudan gizlilik talepleri ve başlatılmış işlemlerin güvenli tamamlanması mevcut kurallarına tabidir. Denetim kayıtları mevcut süresiz saklama politikasındadır.
