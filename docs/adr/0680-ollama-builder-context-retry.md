# ADR 0680 — Ollama builder isteği için bağlamı bir kez genişlet

Durum: Kabul edildi

## Bağlam

Araç şeması uyarlamasından sonraki altmış referans isteği Ollama tarafından ayrıştırıldı. İsteklerin 5.528–5.582 tokenlık girdileri hizmetin 4.096 token sınırına sığmadı ve HTTP 400 döndü.

## Karar

Araçlı builder isteği yalnız HTTP 400 yanıtında açık bağlam aşımı varsa bir kez daha gönderilir. `num_ctx` girdi ve istenen çıktı payını kapsayan ikinin kuvvetine yükselir. Üst sınır 16.384 token ve modelin bildirdiği bağlam kapasitesinin küçüğüdür. Sınır yetmiyorsa sağlayıcı hatası döner. İlk ve ikinci istek aynı onaylı bağlantıyı ve iptal sinyalini kullanır.

## Sonuçlar

Daha büyük bağlam yalnız gerektiğinde istenir ve Ollama kurulumunun varsayılanı normal çağrılarda kullanılır. Üretimden önce reddedilen ölçüm kalite puanı olarak yorumlanmaz. [Ollama bağlam ayarı](https://docs.ollama.com/faq)
