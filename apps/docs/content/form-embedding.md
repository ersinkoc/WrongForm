# Formu başka bir siteye ekleme

1. Form düzenleyicisini açın. **Doldurma ayarları** bölümünde formun yer alacağı sitelerin tam adresini ayrı satırlara yazın. Örneğin `https://www.example.org` veya `https://portal.example.org:8443`. Boş liste genel formu herhangi bir HTTP(S) sitesine açar.
2. Formu yayımlayın. Form ayrıntılarında **Paylaş → Gömme** bölümünü açın.
3. **Sayfa içinde**, **Açılır pencere** veya **Kenar paneli** görünümünü seçin. Kodu kopyalayıp sitenizin HTML alanına yapıştırın.

```html
<script src="https://forms.example.org/embed.js" async></script>
<wrongform-form
  src="https://forms.example.org/f/demo/ekipman"
  mode="inline"
  title="Ekipman talebi"
  lang="tr"
></wrongform-form>
```

Bir sayfada birden çok form varsa betiği bir kez ekleyin. Açma düğmesini `label` ile adlandırabilirsiniz. `prefill-department="Tasarim"` gibi değerler, formun URL ön doldurma politikasına tabidir.

Sitenizin İçerik Güvenliği Politikası varsa `script-src` ve `frame-src` yönergelerine WrongForm kurulumunun origin'ini ekleyin. Formun izin verdiği sitelerin listesi her yayında güncellenir.
