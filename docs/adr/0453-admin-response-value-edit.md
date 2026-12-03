# ADR 0453 — Yayımlanmış şemayla yanıt değerlerini düzenleme

Durum: Kabul edildi

## Bağlam

Yönetim kullanıcısı, yanıtı daha yeni bir form yayımlanmış olsa dahi gönderildiği sürümün kurallarıyla düzeltebilmelidir.

## Karar

Aynı revizyonlu PATCH, üst düzey `values` alanlarını saklanan yanıta uygular. Sunucu gönderinin yayınını, eklenti kilidini ve varsa özgün oturum bağlamını kullanarak birleşik yanıtı yeniden değerlendirir. Oturumda kilitli ve doğrulanmış alanlar özgün değerini korur. Gizli, pasif ve tanımsız değerler motorun normal gönderim kurallarına tabidir. Var olan ek referansı aynı alan yolunda korunabilir.

Doğrulamadan sonra güncel yetki, revizyon ve yayın bağlamı yeniden okunur. Yanıt, metadata ve geçmiş aynı işlemde yazılır. `edited` olayı değişen alanları ve güvenli değerleri taşır. Hassas alanın iki değeri maskelenir. `submission.updated` olayı yalnız düzenleyen türü ve değişen anahtarları taşır.

## Sonuçlar

Geç gelen bir düzenleme daha yeni yanıtın üzerine yazamaz. Dosyanın baytları ve yanıtın ilk iletişim kimliği bu işlemle değişmez.
