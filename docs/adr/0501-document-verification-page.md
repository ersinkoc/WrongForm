# ADR 0501 — Oturumsuz belge doğrulama ekranı

Durum: Kabul edildi

## Bağlam

QR veya paylaşılan doğrulama adresini açan kişi, kuruluş hesabı olmadan elindeki PDF'yi karşılaştırabilmelidir.

## Karar

Kurulum alanındaki `/v/:verifyCode` yolu, ortak React dağıtımını kuruluş eklentileri olmadan başlatır. Üstveri ve karşılaştırma mevcut iki doğrulama ucunu kullanır. Belgeler dizine eklenmez ve yanıtlar önbellekte kalmaz.

Ekran Türkçe ve İngilizce görüntülenebilir. PDF tarayıcıda en fazla 32 MiB olarak okunur, Web Crypto SHA-256 hesaplar. İptal edilen belgenin aynı dosyası eşleşse bile durum iptal edilmiş olarak öne çıkar. Doğrulama durumu, yanıt statüsünden bağımsızdır.

## Sonuçlar

Bir dosya seçici ve canlı sonuç alanı klavyeden çalışır. İsteğe bağlı kuruluş logosu atanmış markadan ayrı olarak çözümlenir.
