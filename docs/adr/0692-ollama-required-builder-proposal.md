# ADR 0692 — Ollama’da form işleminin adını argümanlarından ayır

Durum: Kabul edildi

## Bağlam

Yerel model, zorunlu form önerisinin geniş araç şemasıyla yeni alanlar yerine geçersiz düzenlemeler üretiyor. İşlem adı argümanlardan önce seçildiğinde sentetik üretim örneklerinde yeni alanlar çıktı.

## Karar

Ollama sağlayıcısı açıkça seçilen `propose_changes` üretim veya düzenleme aracının şemasını yapılandırılmış çıktı olarak gönderir. Her işlem önce `action` adını ve ardından `arguments` nesnesini taşır. Boş form üretiminde oluşturma işlemleri seçilir. Tam yanıt normal öneri argümanlarına dönüştürülür.

## Sonuçlar

Açık araç seçimi olan sohbet, yerel araç protokolünü kullanır. Taslak doğrulaması, inceleme, sağlayıcı sınırları ve bağlam yeniden denemesi korunur.
