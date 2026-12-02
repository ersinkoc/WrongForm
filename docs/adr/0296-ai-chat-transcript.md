# ADR 0296 — Editörde AI sohbeti ve öneriye geçiş

Durum: Kabul edildi

## Bağlam

Sohbet kayıtlı formun tamamını kullanır ve yanıtı akışla iletir. AI kullanma izni olan bir form okuyucusu sohbet edebilir. Bir öneriyi kaydetmek formu düzenleme izni gerektirir.

## Karar

Sohbet editörde ayrı bir paneldir. Tamamlanmış konuşma editör oturumu belleğinde kalır. İstek son altı tamamlanmış soru ve yanıt çiftini, API metin sınırına uyarak gönderir. Kapanış ve durdurma devam eden isteği iptal eder. Kullanıcı metni düzenleyip tekrar gönderebilir. Yeniden deneme önceki denemenin geçici yanıtını değiştirir.

Dar ekranda editör başlığı, görünüm sekmeleri ve taslak eylemleri ayrı satırlara sığar. Öneri sohbette inceleme düğmesi açar. İnceleme komutun Önce ve Sonra bileşenini, seçili onayı ve taslak makbuzunu kullanır. Okuma izni olan kişi karşılaştırabilir. Düzenleme izni olan kişi geçerli seçimi kaydedebilir.

## Sonuçlar

Sohbet için yeni kalıcı kayıt oluşmaz. Tamamlanmayan yanıt bir sonraki isteğin geçmişine alınmaz. Önerinin onayı normal taslak geçmişindedir.
