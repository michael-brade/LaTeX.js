import { Macro, Args } from '../../macros.ts';

import { Url } from './url.ts';


// hyperref loads url, which defines \url
export class Hyperref extends Url
{
    @Macro('H')
    @Args('o?', 'u', 'g')
    public href(opts: any, url: string, txt: string): any[]
    {
        return [this.g.createLink(url, txt)];
    }

    @Macro('H')
    @Args('u')
    public nolinkurl(url: string): any[]
    {
        return [this.g.createLink(undefined, this.g.createText(url))];
    }

    // the options of hyperref only change the PDF and the look of the links
    @Macro('HV')
    @Args('r')
    public hypersetup(_options: string): void {}

    // TODO
    // \hyperbaseurl  HV u

    // \hyperref[label]{link text} --- like \ref{label}, but use "link text" for display
    // @Macro('H')
    // @Args('o?', 'g')
    // public hyperref(label: any, txt: string): any[] {
    //     return [this.g.ref(label)];
    // }
}
