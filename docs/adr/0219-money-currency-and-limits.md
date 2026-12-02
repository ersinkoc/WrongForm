# 0219 — Para birimi seçimi ve kesin tutar sınırları

Durum: Kabul edildi

## Bağlam

Bir form, farklı para birimleriyle aynı tür masraf veya teklif toplayabilir. Alt ve üst sınırın para hassasiyeti ve negatif sayılarla da çalışması gerekir.

## Karar

- `currency` varsayılan koddur. `currencies` ayarlardan aranan ek kodlardır. Hazır değer olmayan alan varsayılan kodu gösterir. Birden çok kod varsa katılımcı Radix listesinden seçim yapar.
- `min` ve `max` nokta veya virgül içerebilen kesin ondalık metinlerdir. Dahil sınırlar izinli kodların ana birimlerine aynı sayısal değerle uygulanır. Karşılaştırma tam sayı ölçeklemeyle yapılır.
- Para birimi değiştiğinde ana birim sayısı tam temsil edilebiliyorsa yeni alt birime çevrilir. Yeni kod daha az basamak taşıyorsa gereken düzeltme için metin görünür ve geçersiz kalır.
- Geçerli yanıt ve dışa aktarım katılımcının seçtiği kodu taşır. Tek kodla kurulmuş alanlar aynı giriş ve değer sözleşmesini kullanır.

## Sonuçlar

Kod değişikliği ve sınırlar kur hesabı gerektirmez. Tutar hassasiyeti tarayıcı ve sunucuda ortak ECMA-402 kuralını kullanır.
